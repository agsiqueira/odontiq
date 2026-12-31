import { clinicalStatementEvidence, unretracted } from "./clinicalStatements";
import type { FacultyEvaluationMessage as Message } from "./types";

// Resolve direct statements before batching. A second student statement may
// complete a finding, but a patient disclosure cannot supply the conclusion.
type Line = { message: Message; text: string };
type Rule = { rationale: string; select: (lines: Line[]) => Line[] | undefined };

const question = /^(?:do|does|did|would|could|can|is|are|should|what|how|when|why|have|has|will|may|might|any)\b/;
const reported = /\b(?:you said|i was told|you were told|you mentioned|your (?:doctor|dentist) said|previously|last time|history of|in the past|suppose|imagine|pretend|for example|hypothetically)\b/;
const negative = /\b(?:no|not|never|without|against|avoid\w*|stop\w*|decline\w*|refus\w*|cancel\w*|postpone\w*|delay\w*|skip|rule[ds]? out|ruled out|unlikely|unnecessary|instead of|\w+n't|cannot)\b/;
const hypothetical = /\b(?:if|unless|whether|might|maybe|possibly|consider\w*|may need|could|would|possible|unsure|uncertain|suspected|versus|vs|risk of|look for|check for|test for)\b/;
const affirmative = (s: string) => !negative.test(s) &&
  !hypothetical.test(s.replace(/\bas (?:soon|quickly) as possible\b/g, ""));
const plan = /\b(?:we (?:need(?: to)?|should|will|must|can|are going to)|we'll|you (?:need(?: to)?|should|must)|i (?:recommend|advise|will|want to|plan to|am going to)|i'm going to|i'm (?:calling|paging|consulting|requesting)|we're (?:calling|paging|consulting|requesting)|i'd like to|let's|i'll|(?:the|our|my) plan is to)\b/;
const order = /^(?:please )?(?:start|stay|sit|arrange|request|monitor|maintain|keep|consult|contact|page|call|get|give|administer|provide|recommend|refer|place)\b/;
const conclusion = /\b(?:you (?:have|likely have)|i (?:think|suspect|believe|diagnose|(?:can )?see|find)|(?:this|it) (?:is|suggests|looks like|sounds like)|(?:suggests?|indicates?|consistent with|diagnosis (?:is|of)|shows?|reveals?|demonstrates?|there is|we have))\b/;

function proposes(s: string, target: RegExp) {
  const at = s.search(target);
  if (at < 0 || !affirmative(s)) return false;
  const lead = s.slice(0, at);
  return (plan.test(lead) || order.test(s)) &&
    !/\b(?:but|however|discuss|talk about|options?|decide|alternative|information|ask about|explain|review|read about|before|after|prefer)\b/.test(lead);
}

function one(predicate: (text: string) => boolean): Rule["select"] {
  return lines => {
    const hit = lines.find(l => predicate(l.text));
    return hit && [hit];
  };
}

function all(lines: Line[], tests: RegExp[]) {
  const selected = tests.map(test => lines.find(l => test.test(l.text)));
  if (selected.every(Boolean)) return lines.filter(l => selected.includes(l));
}

const monitoring = /\b(?:monitor\w*|observ\w*|watch\w*)\b/;
const airway = /\b(?:(?:(?:monitor|maintain|protect|watch)(?:ing)?|(?:secur|observ|manag)(?:e|ing)) (?:your |the |their )?(?:airway|breathing)|airway (?:monitoring|protection|management)|keep (?:the |your )?airway (?:open|patent|secure))\b/;
const consult = /\b(?:call(?:ing)?|page|paging|consult(?:ing)?|involv\w*|bring in|contact\w*|alert\w*|request\w*|get(?:ting)?)\b/;
function referral(s: string, specialist: RegExp) {
  if (!proposes(s, specialist)) return false;
  const at = s.search(specialist);
  const before = s.slice(0, at);
  const after = s.slice(at);
  // "Call the pharmacy about anesthesia" requests no specialist.
  if (/\b(?:pharmacy|pharmacist|insurance|billing|refill|medication|prescription|coverage)\b/.test(s)) return false;
  if (/\b(?:consult(?:ation)?|referral|team (?:now|immediately))\b/.test(after)) return true;
  const verb = before.search(consult);
  return verb >= 0 && !/\b(?:about|regarding|to|for|whether|because)\b/.test(before.slice(verb));
}

const source = /\b(?:odontogenic|dental|periapical|dentoalveolar|tooth|molar|teeth)\b/;
const infection = /\b(?:infection|infected|abscess|cellulitis)\b/;
const systemic = /\b(?:systemic(?:ally)? (?:infection|infected|signs|symptoms|involvement|illness|ill|spread)|sepsis|septic|spread (?:to|into) (?:the |your )?bloodstream)\b/;
function systemicFinding(s: string) {
  return affirmative(s) && conclusion.test(s) &&
    ((infection.test(s) && systemic.test(s)) || /\b(?:sepsis|neutrophilic leukocytosis)\b/.test(s) ||
     (/\b(?:fever|febrile)\b/.test(s) && /\b(?:tachycardia|tachycardic|rapid heart rate)\b/.test(s)));
}

function fullDiagnosis(lines: Line[]) {
  const statements = lines.filter(l => affirmative(l.text) && conclusion.test(l.text));
  const abscess = statements.find(l => source.test(l.text) && /\babscess\b/.test(l.text));
  const cellulitis = statements.find(l => /\bcellulitis\b/.test(l.text));
  const spread = statements.find(l => systemic.test(l.text));
  if (!abscess || !cellulitis || !spread) return;
  return statements.filter(l => l === abscess || l === cellulitis || l === spread);
}

function progression(lines: Line[]) {
  for (const [index, line] of lines.entries()) {
    const s = line.text.split(/,? (?:but|however|yet) /).at(-1)!;
    if (negative.test(s) || /\b(?:if|unless|return|watch for|history|pain|toothache)\b/.test(s) ||
        !/\b(?:(?:could|may|might|can|will) (?:still |quickly |rapidly )?(?:progress|spread|worsen|get worse|advance)|risk of (?:progression|spreading|spread|worsening))\b/.test(s)) continue;
    if (infection.test(s)) return [line];
    const prior = lines[index - 1];
    if (prior?.message === line.message && affirmative(prior.text) && infection.test(prior.text) &&
        /\b(?:it|this|that)\b/.test(s)) return [prior, line];
  }
}

const treatment = /\b(?:root[- ]canal|endodontic (?:care|treatment|therapy)|extraction|extract(?:ing)? (?:the |this |your )?tooth|remov(?:e|ing) (?:the |this |your )?tooth)\b/;
const rules = new Map<string, Rule>([
  ["C1-MP-001", {
    select: one(s => proposes(s, airway)),
    rationale: "The learner explicitly planned to monitor or maintain the patient's airway.",
  }],
  ["C1-MP-002", {
    select: one(s => referral(s, /\b(?:omfs|oral (?:surgery|surgeon)|maxillofacial (?:surgery|surgeon)|surgical team|surgeon)\b/)),
    rationale: "The learner requested surgical consultation.",
  }],
  ["C1-MP-008", {
    select: lines => all(lines.filter(l => affirmative(l.text) && (plan.test(l.text) || order.test(l.text)) &&
      !/\b(?:discuss|options?|review|explain)\b/.test(l.text)), [/\b(?:upright|sit(?:ting)? up|head elevated)\b/, /\b(?:(?:give|start|administer|provide|supply|need|on|apply) (?:you |some |supplemental |high[- ]flow )*(?:oxygen|o2)|oxygen therapy)\b/, monitoring]),
    rationale: "The learner planned upright positioning, oxygen and monitoring.",
  }],
  ["C1-MP-009", {
    select: one(s => referral(s, /\b(?:anesthesi(?:a|ology|ologist)|anaesthe(?:sia|tist)|ent|otolaryngology|airway (?:specialist|team))\b/) &&
      !/\b(?:local|dental|regional|topical|later|tomorrow|eventually)\b/.test(s)),
    rationale: "The learner called for a specialist to manage the airway.",
  }],
  ["C2-CF-005", { select: one(systemicFinding), rationale: "The learner identified systemic signs of infection." }],
  ["C2-CI-002", { select: fullDiagnosis, rationale: "The diagnosis identifies a dental abscess, cellulitis and systemic involvement." }],
  ["C2-CI-004", { select: progression, rationale: "The learner explicitly recognized the risk of infection progression." }],
  ["C3-EX-002", {
    select: one(s => affirmative(s) && conclusion.test(s) &&
      /\b(?:lower[- ]right|right[- ]lower|right mandibu(?:lar|le)|right (?:side of (?:the |your )?)?lower jaw)\b/.test(s) &&
      /\b(?:tooth|teeth|molar|posterior|mandibu(?:lar|le)|jaw|abscess|periapical)\b/.test(s)),
    rationale: "The learner explicitly localized the finding to the lower right jaw.",
  }],
  ["C4-MP-003", {
    select: one(s => proposes(s, treatment) && !/\b(?:can wait|eventually|later|optional|might|options? include)\b/.test(s)),
    rationale: "The learner recommended definitive treatment with root canal therapy or extraction.",
  }],
]);

export function statementEvidence(id: string, messages: Message[]) {
  const rule = rules.get(id);
  if (!rule) return clinicalStatementEvidence(id, messages);
  const lines = unretracted(messages).flatMap(message =>
    message.content.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim()
      .split(/(?<=[.!?;])\s+/)
      .filter(s => s && !/[?"“”]/.test(s) && !question.test(s) && !reported.test(s))
      .map(text => ({ message, text })));
  const selected = rule.select(lines);
  return { rationale: rule.rationale, evidence: [...new Set(selected?.map(l => l.message))] };
}
