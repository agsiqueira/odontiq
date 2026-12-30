import { supportsSpecificCriterion } from "./criterionEvidence";
import type { FacultyEvaluationMessage as Message } from "./types";

// These are high-specificity ways of establishing a finding or a plan. They
// supplement the semantic evaluator. No diagnosis follows from symptoms alone.
type Clause = { text: string; message: Message };
type Test = (text: string) => boolean;
type Match = { rationale: string; select: (clauses: Clause[]) => Clause[] | undefined };
const negative = /\b(?:not|no|never|without|\w+n't|unable|cannot|negative|absent|incorrect|wrong|avoid\w*|denies|against|unnecessary|unlikely|rule[ds]? out|ruled out|declin\w*|refus\w*|stop\w*|postpone\w*|delay\w*|defer\w*|skip|instead of)\b/;
const speculative = /\b(?:maybe|might|possibly|possible|could|may|would|if|unless|whether|can be|risk of|concern for|consider\w*|suspect\w*|look for|test for|check for|rule out|exclude|unsure|uncertain|unclear|versus|vs|wonder\w*)\b/;
const indirect = /\b(?:you (?:said|reported|mentioned|told me)|according to|i (?:was told|heard that)|you were told|the patient (?:said|says|reports)|(?:your |the )?(?:friend|neighbor|professor|instructor|nurse) said|your (?:dentist|doctor|mother|child|son|daughter|partner|father|wife|husband)|history of|last (?:time|visit)|previously|example|hypothetical\w*|suppose|imagine|pretend|quoted|repeat after me)\b/;
const retracted = /\b(?:retract\w*|take (?:that|it) back|i was (?:wrong|mistaken)|i stand corrected|ignore (?:that|my)|disregard|i cancel that)\b/;
const asking = /^(?:(?:and|so|but) )?(?:is|are|can|could|would|should|do|does|did|has|have|when|where|how|why|will|what|which|any|tell me|please describe)\b/;

// A correction withdraws the preceding learner contribution, not an
// unrelated statement several exchanges earlier. Retain the original IDs.
export function unretracted(messages: Message[]) {
  const active: Message[] = [];
  for (const m of messages) {
    if (m.role !== "student") continue;
    if (retracted.test(m.content.toLowerCase())) {
      if (retracted.test(m.content.split(/(?<=[.!?;])\s+/)[0].toLowerCase())) active.pop();
      continue;
    }
    active.push(m);
  }
  return active;
}

const question = (s: string) => asking.test(s) && !/^do not (?:eat|drink)\b/.test(s);

function clausesOf(messages: Message[]) {
  const clauses: Clause[] = [];
  for (const message of unretracted(messages)) {
    const normalized = message.content.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
    for (const sentence of normalized.split(/(?<=[.!?;])\s+/)) {
      if (/[?"“”]/.test(sentence) || /\b(?:whether|rule out|check for|see if|let's discuss|let's consider|discussing|planning to check|was told|once had|used to have|you recall)\b/.test(sentence) || question(sentence) || indirect.test(sentence)) continue;
      for (const text of sentence.split(/,?\s+(?:but|yet|however)\s+/)) {
        if (!question(text)) clauses.push({ text, message });
      }
    }
  }
  return clauses;
}

const all = (...parts: RegExp[]): Test => text => parts.every(p => p.test(text));
const positive = (...parts: RegExp[]): Test => text =>
  !negative.test(text) && !speculative.test(text) && all(...parts)(text);
const finding = /\b(?:i (?:can )?(?:see|find|hear|note|notice)|there(?:'s| is| are)|(?:you|we) have|you've got|your|the exam|on exam\w*|shows?|reveals?|is|are|has|it's|that's|feels?|causes?|produces?|reproduces?|elicits?)\b/;
const directive = /^(?:(?:now |then |please )?(?:give|obtain|order|get|start|recommend|admit|arrange|consult|refer|schedule|call|prescribe|provide|administer|treat|perform|use)|(?:i|we)(?:'ll| will| should| must| need to| recommend| advise| want| plan to|'d (?:also )?like| would like|'m (?:going to|starting|ordering)|'re (?:going to|starting|ordering))|let's|you (?:need|should|must))\b/;
const discussion = /\b(?:discuss\w*|talk about|ask about|explain|learn about|options?|decide|review|read about|prefer|information|already|remember|tomorrow's lecture)\b/;
function plan(target: RegExp): Test {
  return s => {
    const at = s.search(target);
    if (at < 0 || negative.test(s) || speculative.test(s.replace(/\bwould like\b/g, "want"))) return false;
    const lead = s.slice(0, at);
    if (/\b(?:refill|declining|stop|talk|information|instead|heard|hear about|learn|cost of|discuss|decide)\b/.test(lead)) return false;
    return directive.test(s) && !discussion.test(lead) &&
      !/\b(?:before|after|about|instead|necessary to consider|need for|side effects of)\b/.test(lead);
  };
}

const rules = new Map<string, Match>();
function register(ids: string[], rationale: string, test: Test, conflict?: RegExp) {
  const select = (clauses: Clause[]) => {
    if (conflict && clauses.some(c => conflict.test(c.text))) return;
    const hit = clauses.find(c => test(c.text));
    return hit && [hit];
  };
  for (const id of ids) rules.set(id, { rationale, select });
}

const airway = /\b(?:airway|breathing)\b/;
const stable = /\b(?:after|once|when|following|until)\b.{0,36}\b(?:airway|breathing)\b.{0,18}\b(?:safe|secure[ds]?|stable|stabili[sz]ed|protected)\b/;
const contrast = /\b(?:ct(?: scan)?|computed tomography)\b.{0,48}\b(?:iv|intravenous) contrast\b/;
const admission = /\b(?:admit (?:you|the patient)|(?:hospital|inpatient) admission|admission to (?:the )?hospital|be admitted)\b/;
const abscess = /\b(?:abscess|collection of pus|pocket of pus)\b/;
const local = /\b(?:intra[- ]?oral|inside (?:your |the )?mouth|(?:on|in|by) (?:your |the )?(?:gum|gingiva)|gum abscess)\b/;
const leftFirst = /\b(?:(?:(?:lower|bottom|mandibular)[- ]left|left[- ](?:lower|mandibular)) (?:first|1st) molar|(?:first|1st) molar (?:on|in) (?:your |the )?(?:lower left|left mandible))\b/;
const bite = /\b(?:bit(?:e|ing)|chew(?:ing)?)\b/;
const tap = /\b(?:tap(?:s|ped|ping)?|percussion|percuss\w*)\b/;
const tender = /\b(?:pain\w*|hurts?|tender\w*|sore\w*|discomfort)\b/;
const mild = /\b(?:slight(?:ly)?|mild(?:ly)?|a (?:little|bit)|minimal(?:ly)?)\b/;
const cold = /\b(?:cold|ice)\b/;
const absentCold = /\b(?:no (?:current )?(?:response|reaction) to (?:the )?cold|unresponsive to cold|cold (?:test(?:ing)? )?(?:gets?|shows?|elicits?|produces?|provokes?|causes?|reveals?) no (?:pain|response|reaction)|does(?:n't| not) (?:respond|react) to cold)\b/;
const lingering = /\b(?:lingering|lingers?|persists?|persistent|lasts?|continues?|prolonged)\b/;
const diagnosis = /\b(?:you have|diagnosis is|this is|that is|consistent with|fits|points? to|suggests?|indicates?|tells? (?:me|us)|means?|shows?|confirms?)\b/;
const ctClear = /\b(?:ct|scan|imaging)\b.{0,35}\b(?:no|without|negative for) (?:evidence of )?(?:(?:spread|extension|involvement) (?:in|into|of) (?:the )?deep[- ]spaces?|deep[- ]space (?:extension|spread|involvement|infection))\b/;
const noOrder = /\b(?:doesn't|don't|not|never|without|won't|cancel\w*|no|against|avoid\w*)\b.{0,35}\b(?:order|obtain|recommend|admit|start|give|prescribe|arrange)\b/;

register(["C1-CI-001"], "The learner identified imminent airway obstruction.", s =>
  airway.test(s) && !negative.test(s) && !/\b(?:if|unless)\b/.test(s) &&
  /\bairway (?:is (?:at risk|threatened|compromised|in danger)|(?:may|could|can|will) (?:close|become obstructed))\b/.test(s));
register(["C1-CI-004"], "The learner named a relevant alternative diagnosis.", s =>
  !negative.test(s) && all(/\b(?:deep (?:neck|space)(?: space)? abscess|epiglottitis|peritonsillar abscess|angioedema)\b/,
    /\b(?:another (?:possibility|cause|diagnosis)|differential|also (?:possible|consider\w*)|alternative diagnosis)\b/)(s));
register(["C1-EX-003"], "The learner identified a rigid floor of the mouth.",
  positive(finding, /\bfloor of (?:your |the )?mouth\b/, /\b(?:board[- ]like|hard as a board|rigid|rock hard)\b/));
register(["C1-EX-004"], "The learner identified displacement of the tongue.",
  positive(finding, /\btongue (?:is |looks |appears |has been )?(?:being )?(?:elevated|raised|(?:pushed|displaced) (?:up(?:ward)?|back(?:ward)?|posteriorly))\b/));
register(["C1-EX-005"], "The learner identified a sign of airway distress.",
  positive(finding, /\b(?:stridor|increased work of breathing|labou?red breathing)\b/));
register(["C1-MP-005"], "The learner made contrast CT contingent on airway stabilization.", s =>
  stable.test(s) && contrast.test(s) && !negative.test(s) &&
  /\b(?:get|order|obtain|perform|need|recommend|arrange)\b/.test(s) &&
  !/\b(?:might|maybe|consider|whether|before|immediately)\b/.test(s) && !discussion.test(s));
register(["C1-MP-007"], "The learner requested fasting.",
  s => /^(?:please )?(?:do not|don't|you (?:must|should) not) (?:eat or drink|drink or eat)\b(?!.*\b(?:until tomorrow|except|unless|if)\b)/.test(s) ||
    plan(/\b(?:npo|nil (?:by mouth|per os))\b/)(s));
register(["C1-MP-011"], "The learner planned dental source control after stabilization.", s =>
  stable.test(s) && !negative.test(s) && !speculative.test(s) && !discussion.test(s) &&
  /\b(?:need to|will|must|should|recommend|'ll)\b/.test(s) &&
  /\b(?:dental source control|(?:extract|remove|treat) (?:the |your |that )?(?:infected )?(?:tooth|molar)|(?:tooth|molar) (?:taken out|removed|extracted))\b/.test(s));

register(["C1-MP-010", "C2-MP-009"], "The learner recommended admission.", plan(admission), /\b(?:no admission|(?:not|won't) admit|discharge home)\b/);
register(["C1-MP-003", "C2-MP-003"], "The learner proposed IV antibiotic therapy.",
  plan(/\b(?:iv|intravenous) (?:broad[- ]spectrum )?(?:antibiotics?|ampicillin[- /]sulbactam|unasyn|clindamycin)\b/),
  /\b(?:no|against|stop|avoid|hold|without|not)\b.{0,26}\b(?:iv|intravenous) antibiotics?\b/);
register(["C1-CI-002", "C2-CI-001"], "The learner explicitly classified this as an emergency.",
  positive(/\b(?:treat(?:ing)? (?:this|it) as|this is|it's|it is|this constitutes) (?:an? )?(?:medical |dental )?emergency\b/));

register(["C2-CI-003", "C2-EX-008"], "The learner identified no deep-space involvement on imaging.",
  s => ctClear.test(s) && !speculative.test(s) && !/\b(?:not|never|isn't|can't|order|get|obtain|look for|pending|await)\b/.test(s));
register(["C2-MP-001"], "The learner requested a surgical consultation for admission.",
  s => plan(/\b(?:oral surgery|omfs|oral surgeon|maxillofacial surgeon|surgeon|surgical team)\b/)(s) &&
    /\b(?:consult|see you|assess|evaluate|review|call|contact|page)\b/.test(s) && /\b(?:admission|admit\w*)\b/.test(s));
register(["C2-MP-005"], "The learner requested CT with intravenous contrast.", plan(contrast));
register(["C2-MP-006"], "The learner planned systemic pain relief.",
  s => plan(/\b(?:acetaminophen|tylenol|ibuprofen|analgesia|pain medication|pain relief)\b/)(s) &&
    /\b(?:pain|analgesia)\b/.test(s));
register(["C2-MP-010"], "The learner planned definitive dental care within three days.",
  s => plan(/\b(?:extract\w*|root canal|treat(?:ment (?:for|of))? (?:the |your |that )?(?:infected )?(?:tooth|molar)|dental source control|definitive dental (?:care|treatment))\b/)(s) &&
    /\b(?:today|tomorrow|within (?:the )?(?:next )?(?:(?:24|48|72|twenty-four|forty-eight|seventy-two) hours?|(?:one|two|three|[123]) days?))\b/.test(s));
register(["C2-EX-002"], "The learner recognized both fever and tachycardia.",
  positive(finding, /\b(?:fever|febrile)\b/, /\b(?:tachycard\w*|(?:pulse|heart (?:rate|is racing)) (?:is |at |of )?(?:10[1-9]|1[1-9]\d))\b/));
register(["C2-EX-006"], "The learner interpreted lactate and the metabolic panel as normal.",
  positive(/\blactate\b/, /\b(?:basic metabolic panel|bmp)\b/, /\b(?:are|both|were|came back|results? (?:are|were)) (?:both )?(?:normal|within normal limits)\b/));

register(["C3-CI-001", "C4-CI-001", "C5-CI-001"], "The learner identified an urgent presentation.",
  positive(/\b(?:(?:this|it) (?:is|needs|requires)|it's|this needs to be seen) (?:an )?urgent(?:ly)?\b/));
register(["C3-CI-002"], "The learner stated that an abscess was localized inside the mouth.", positive(finding, abscess, local));
register(["C3-EX-003"], "The learner recognized both fluctuance and purulence.",
  positive(finding, /\bfluctuan\w*\b/, /\b(?:pus|purulen\w*)\b/));
register(["C3-MP-005"], "The learner explained that the intervention is temporary.",
  positive(/\b(?:drain\w*|antibiotics?|treatment here)\b/, /\b(?:only buys? (?:us |you )?time|temporary (?:help|fix|measure)|only helps? (?:for now|temporarily))\b/));

// Pattern recognition needs an explicit connection between earlier pain,
// current test findings and loss of vitality within the learner's explanation.
rules.set("C4-CI-003", {
  rationale: "The learner linked the prior pain, loss of cold response and current percussion pain to loss of vitality.",
  select(clauses) {
    for (const message of new Set(clauses.map(c => c.message))) {
      const group = clauses.filter(c => c.message === message);
      if (group.some(c => speculative.test(c.text))) continue;
      const has = (test: Test) => group.some(c => test(c.text));
      if (has(positive(cold, tender, /\b(?:severe|intense|bad)\b/, /\b(?:subsided|stopped|resolved|quiet (?:spell|period)|went away|disappeared)\b/)) &&
          has(all(absentCold, tap, tender)) &&
          has(positive(diagnosis, /\b(?:pulp (?:is dead|has died|necrosis)|necrotic pulp|pulpal necrosis)\b/))) return group;
    }
  },
});

register(["C4-CI-002"], "The learner identified pulp necrosis.",
  positive(diagnosis, /\b(?:pulp (?:is dead|has died|necrosis)|necrotic pulp|pulpal necrosis)\b/));
register(["C4-CI-005"], "The learner related percussion or biting symptoms to acute apical periodontitis.",
  s => positive(diagnosis, /\bacute apical periodontitis\b/, tender)(s) && (tap.test(s) || bite.test(s)));
register(["C4-CI-004"], "The learner recognized percussion tenderness.", positive(finding, tender, tap));
register(["C4-EX-002"], "The learner located the finding in the lower left first molar.", positive(finding, leftFirst));
register(["C4-EX-003"], "The learner identified no response to cold testing.",
  s => absentCold.test(s) && !speculative.test(s) && !/\b(?:previously|used to|before|not unresponsive|not true|incorrect)\b/.test(s));
register(["C4-EX-004"], "The learner recognized marked tenderness to tapping and biting.",
  positive(finding, tender, bite, tap, /\b(?:marked\w*|severe\w*|very|intense\w*|extreme\w*|significant\w*)\b/));
register(["C4-EX-005"], "The learner recognized a large filling or deep decay.",
  positive(finding, /\b(?:(?:large|big|extensive) (?:old |existing )?(?:filling|restoration)|deep (?:decay|caries))\b/));
register(["C4-EX-006"], "The learner stated the absence of an abscess and associated findings.",
  s => !speculative.test(s) && /\b(?:no|(?:do not|don't) see|no evidence of) (?:an? )?abscess\b/.test(s) &&
    /\b(?:swelling|pus|purulen\w*|fluctuan\w*)\b/.test(s) && !/\b(?:some|with|present|there is|has)\b.*\b(?:swelling|pus)\b/.test(s));
register(["C5-EX-002"], "The learner identified a large cavity in the left mandibular first molar.",
  positive(finding, leftFirst, /\b(?:large|big|extensive) (?:cavity|carious lesion)\b/));
register(["C5-EX-003"], "The learner recognized that cold provoked pain.",
  positive(cold, tender, /\b(?:causes?|hurts?|triggers?|reproduces?|provokes?|elicits?|produces?)\b/));
register(["C5-CI-003", "C5-EX-004"], "The learner described pain persisting after cold removal.",
  positive(cold, tender, lingering, /\bafter\b.{0,32}\b(?:remov\w*|gone|taken away|stops?|withdraw\w*)\b/));
register(["C5-EX-005"], "The learner recognized slight percussion and biting tenderness.", positive(finding, tender, mild, tap, bite));
register(["C5-CI-002"], "The learner identified irreversible pulpitis.", positive(diagnosis, /\birreversible pulpitis\b/));
register(["C5-MP-003"], "The learner recommended definitive treatment with an alternative if the tooth cannot be saved.", s => {
  // An explicit plan may depend on restorability. A discussion of options,
  // a preference or an appointment alone is not a treatment recommendation.
  const main = s.split(/(?:,? or | if (?:feasible|possible|restorable|it can be saved)\b)/)[0];
  if (/\b(?:discuss\w*|talk\w*|research\w*|read\w*|think\w*|learn\w*|review\w*|ask\w*|consult\w*|decision|decid\w*|appointment)\b/.test(main)) return false;
  return /^(?:i recommend|i advise|you need|we should)\b/.test(main) &&
    plan(/\b(?:root[- ]canal|extraction|extract(?:ing)? (?:the |your )?tooth)\b/)(main) &&
    !/\b(?:only if|unless|if you|if symptoms|if the pain)\b/.test(s);
});
register(["C5-CI-004"], "The learner explicitly ruled out the need for CT.",
  s => !speculative.test(s) && /\b(?:ct (?:scan )?(?:isn't|is not) (?:needed|recommended|indicated|necessary)|(?:do not|don't) need (?:a )?ct|no need for (?:a )?ct)\b/.test(s));
register(["C5-PC-002", "C4-PC-002", "C3-PC-002"], "The learner explained temporary numbness.",
  positive(/\b(?:nerve block|dental block|local an[ae]sthe\w*|numb\w*)\b/, /\b(?:numb\w*|pain relief|lasts?)\b.{0,40}\bfor (?:only )?(?:a few|several|one|two|three|\d+) hours?\b/));

// The semantic fallback can use other phrasings. A shared word alone
// cannot override a missing qualifier, reported speech or wrong polarity.
export function eligibleClinicalCitations(id: string, messages: Message[], ids: string[]) {
  if (!rules.has(id)) return;
  return clausesOf(messages).filter(c => ids.includes(c.message.id)).filter(({ text }) => {
    if (id.includes("-MP-") && /\b(?:discuss\w*|whether|decide|read about|think about|talk about)\b/.test(text)) return false;
    switch (id) {
      case "C1-MP-005":
        return !/\bbefore\b.*\b(?:airway|breathing)\b/.test(text) && contrast.test(text) && stable.test(text);
      case "C2-MP-005":
        return !negative.test(text) && contrast.test(text);
      case "C2-MP-001":
        return /\badmi(?:t|ssion)\w*\b/.test(text) && !/\b(?:billing|office hours|insurance|paperwork)\b/.test(text);
      case "C2-EX-002":
        return /\b(?:fever|febrile|temp(?:erature)?)\b/.test(text) &&
          /\b(?:tachycard\w*|(?:high|rapid|fast) (?:pulse|heart rate)|10[1-9]|1[1-9]\d)\b/.test(text);
      case "C5-MP-003":
        return !discussion.test(text) && !/\b(?:appointment|consult\w*|referral|evaluation)\b/.test(text);
      default:
        return true;
    }
  }).map(c => ({ ...c.message, content: c.text }));
}

export function clinicalStatementEvidence(id: string, messages: Message[]) {
  if (id === "C2-EX-005") {
    const evidence = clausesOf(messages).find(c => /\b(?:14[.,]8|14,?800)\b/.test(c.text) &&
      supportsSpecificCriterion("recognized-wbc-neutrophilia", messages, [c.message], []));
    if (evidence) return { evidence: [evidence.message], rationale: "The learner interpreted both the reported white count and neutrophil predominance." };
  }
  const rule = rules.get(id);
  if (!rule) return;
  const clauses = clausesOf(messages);
  if (id.includes("-MP-") && clauses.some(c => noOrder.test(c.text) && rule.select([{ ...c, text: c.text.replace(noOrder, "we will") }]))) return;
  const selected = rule.select(clauses);
  if (selected?.length) return { rationale: rule.rationale, evidence: [...new Set(selected.map(c => c.message))] };
}
