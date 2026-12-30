import { unretracted } from "./clinicalStatements";
import { medicationAllergyExchange } from "./criterionEvidence";
import type { FacultyRubricCriterion } from "../types";
import type { FacultyCriterionEvaluation, FacultyEvaluationMessage } from "./types";

// Only a direct statement of the requested action can fill an omitted model
// result. Other phrasings still go through semantic evaluation. These rules
// never infer a diagnosis or plan from a patient reply or a symptom alone.
type Action = (sentence: string) => boolean;
const conditional = /\b(?:if|unless|might|maybe|could|possibly|consider(?:ing)?|instead of|rather than|history of|previously|last time|you said|was told|were told)\b/i;
const negative = /\b(?:no|not|never|without|against|avoid(?:ing)?|stop(?:ping)?|decline|refuse|cancel|postpone|delay|skip|rule out|ruled out|unlikely|\w+n't)\b/i;
const plan = /\b(?:we (?:need(?: to)?|should|will|can)|we'll|you (?:need(?: to)?|should)|i (?:recommend|advise|will|want to)|i'd like to|let's|please|i'll|(?:the|our|my) plan is to)\b/i;
const diagnosis = /\b(?:you (?:have|likely have)|i (?:think|suspect|believe|diagnose)|this (?:is|suggests|looks like|sounds like)|(?:suggest|suggests|indicate|indicates|consistent with|diagnosis is|diagnosis of))\b/i;
const conflictingAdvice = /\b(?:take|use|give|prescribe|start|recommend)\s+(?:some |an? |more )?(?:ibuprofen|advil|motrin|nsaids?|naproxen|aleve|ketorolac|toradol|diclofenac|celecoxib|celebrex)\b/i;
const avoidDrug = /\b(?:avoid|stay away from|do not (?:take|use|give|recommend)|don't (?:take|use|give|recommend)|should not (?:take|use)|shouldn't (?:take|use)|stop taking|recommend against)\s+(?:any |taking |using |giving )?(?:ibuprofen|advil|motrin|nsaids?|naproxen|aleve|ketorolac|toradol|diclofenac|celecoxib|celebrex)\b/i;

function normalize(text: string) {
  return text.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
}

export function learnerAvoidsNsaid(text: string) {
  if (conflictingAdvice.test(normalize(text).replace(avoidDrug, ""))) return false;
  return normalize(text).split(/(?<=[.!?;])\s+/).some(s =>
    !s.includes("?") && !conditional.test(s) && avoidDrug.test(s) &&
    !/\b(?:don't|not|never) avoid\b/i.test(s));
}

function direct(predicate: Action): Action {
  return s => !negative.test(s) && !conditional.test(s) && predicate(s);
}

function recommends(target: RegExp): Action {
  return direct(s => {
    const at = s.search(target);
    if (at < 0 || /\b(?:unnecessary|not needed|optional|can wait|unwarranted|didn't work)\b/i.test(s)) return false;
    const lead = s.slice(0, at);
    // A recommendation for one action cannot be borrowed by a contrast,
    // a question, or a description of another option.
    return !/\b(?:but|however|whether|discuss|talk about|options?|about|ask|decide|alternative|possible|possibly|before|after|decline|refuse|defer|postpone|delay|information|history|instead)\b/i.test(lead)
      && (plan.test(lead) || /^(?:give|order|obtain|start|arrange|administer|perform|recommend)\b/i.test(lead));
  });
}

function identifies(target: RegExp): Action {
  return direct(s => {
    const at = s.search(target);
    return at >= 0 && diagnosis.test(s.slice(0, at)) &&
      !/\b(?:versus|vs|or|risk of|test for|check for|worried about|differential|possible)\b/i.test(s);
  });
}

const promptDentalCare: Action = s =>
  !/\b(?:cancel|miss|delay|postpone|skip|defer|whether|might|wait until|previous)\b/i.test(s) &&
  /\b(?:urgent(?:ly)?|prompt(?:ly)?|today|tomorrow|soon|immediately|within (?:24|48|72) hours)\b/i.test(s)
  && /\b(?:dentist|dental|clinic)\b/i.test(s)
  && /\b(?:arrange|refer|schedule|find|see|visit|go to|appointment|follow[- ]?up)\b/i.test(s);
const affordableCare = direct(s => plan.test(s) && promptDentalCare(s)
  && /\b(?:sliding[- ]scale|low[- ]cost|free|reduced[- ]fee|affordable)\b/i.test(s));
const safetyNet: Action = s => {
  // Conditional instructions may put the action before or after the signs.
  // A symptom question or a future antibiotic plan is not a return precaution.
  if (/^if (?:you |your )/.test(s.toLowerCase()) && !negative.test(s) &&
      /\b(?:swelling|fever|drainage|pus)\b/i.test(s) && /\b(?:breath(?:e|ing)|swallow(?:ing)?|drooling|voice changes?)\b/i.test(s) &&
      /,\s*(?:please |you (?:must|should|need to) )?(?:come back|return|seek (?:emergency|urgent|immediate) (?:care|help))(?: (?:now|immediately|right away|to (?:the )?(?:er|ed)))?[.!]?$/i.test(s)) return true;
  return (
    /^(?:please |you (?:should|must|need to) )?(?:return|come back|seek (?:emergency|urgent|immediate) (?:care|help))\b.{0,32}\b(?:if|for|with|should)\b/i.test(s)
    && /\b(?:swelling|fever|drainage)\b/i.test(s)
    && /\b(?:breath(?:e|ing)|swallow(?:ing)?|drooling|voice changes?)\b/i.test(s)
    && !negative.test(s));
};

const actions: Record<string, Action> = {
  "recognized-impending-airway-compromise": s =>
    /\b(?:swelling|infection|this) (?:could|can|may|will|might) (?:block|obstruct|close|compromise) (?:your |the )?airway\b/i.test(s)
    && !negative.test(s) && !/\bif\b/i.test(s),
  "recognized-emergency-urgency": s => /^(?:this|it|that) (?:is|'s) (?:an? )?(?:medical |dental )?emergency\b/i.test(s)
    && !negative.test(s),
  "recommended-admission": recommends(/\b(?:(?:(?:hospital|inpatient) )?admission|admit you|be admitted)\b/i),
  "recommended-iv-antibiotics": recommends(/\b(?:iv|intravenous) antibiotics?\b/i),
  "recommended-cbc-bmp": direct(s =>
    /^(?:(?:i|we) (?:should|will|recommend|need to)|let's|please|i'll|we'll|order|obtain|check)\b/i.test(s) &&
    /\b(?:cbc|complete blood count)\b/i.test(s) &&
    /\b(?:bmp|basic metabolic panel)\b/i.test(s) &&
    !/\b(?:or|whether|decide|discuss|talk|results?|review|history|normal|already|consider|instead|avoid|only)\b/i.test(s)),
  "recognized-no-abscess-findings": s =>
    /^(?:on exam(?:ination)?,? )?(?:i (?:see|find|observe|note)|there (?:is|are)) no (?:gum |gingival |facial )?(?:swelling (?:or |and |, )?(?:any )?(?:pus|purulence)|(?:pus|purulence) (?:or |and )?swelling)\b/i.test(s) &&
    !/\b(?:but|however|except|if|might|uncertain|actually|some|there's)\b/i.test(s),
  "recommended-lactate": recommends(/\b(?:serum |blood )?lactate(?: level| test)?\b/i),
  "recognized-no-deep-space-involvement": s =>
    /\b(?:ct|scan|imaging)\b.{0,30}\b(?:no|without|doesn't show|does not show|negative for) (?:any )?deep[- ]space (?:involvement|spread|extension|infection)\b/i.test(s)
      && !conditional.test(s) && !/\b(?:can't|cannot|unclear|unsure|inconclusive)\b/i.test(s),
  "diagnosed-right-mandibular-periapical-abscess": s =>
    identifies(/\bperiapical abscess\b/i)(s)
    && /\b(?:lower[- ]right|right[- ]lower|right mandibular|right mandible)\b/i.test(s),
  "offered-incision-and-drainage": recommends(/\b(?:drain (?:the |this |your )?(?:abscess|pus|infection)|incision and drainage|i\s*&\s*d)\b/i),
  "recommended-prompt-dental-follow-up": s =>
    !conditional.test(s) && plan.test(s) && promptDentalCare(s) &&
    !negative.test(s.replace(avoidDrug, "")),
  "explained-temporary-ed-care": s => /\b(?:temporary (?:relief|solution|fix|measure)|only temporary|does(?:n't| not) replace (?:definitive )?dental (?:care|treatment))\b/i.test(s)
    && /\b(?:this|that|it|today|treatment|drainage|antibiotics?|emergency|ed|procedure)\b/i.test(s)
    && !/\b(?:not temporary|isn't temporary|never|no temporary|won't|if|previously)\b/i.test(s),
  "provided-safety-net": safetyNet,
  "provided-infection-safety-net": safetyNet,
  "recognized-acute-apical-periodontitis": identifies(/\bacute apical periodontitis\b/i),
  "recognized-necrotic-pulp": identifies(/\b(?:necrotic pulp|pulp(?:al)? necrosis)\b/i),
  "recognized-irreversible-pulpitis": identifies(/\birreversible pulpitis\b/i),
  "recognized-antibiotics-not-recommended": s =>
    /\b(?:antibiotics? (?:won't|will not|wouldn't|would not) (?:resolve|fix|help|treat|cure)|antibiotics? (?:are not|aren't|would not be) (?:indicated|needed|recommended|appropriate)|(?:don't|do not) (?:need|recommend) antibiotics?)\b/i.test(s)
    && !conditional.test(s) && !/\b(?:alone|by themselves|but|however)\b/i.test(s),
  "planned-around-access-barrier": affordableCare,
  "planned-around-financial-access-barrier": affordableCare,
};

const biting = /\b(?:bit(?:e|ing)|chew(?:ing)?|tap(?:ping)?|percussion)\b/i;
const pain = /\b(?:pain(?:ful)?|hurts?|sore|tender|worse|discomfort)\b/i;
const inquiry = /^(?:do(?:es)?|can|is|are|did|what|how|when|any|have|would|has|could)\b/i;

export function statesAction(criterion: FacultyRubricCriterion, text: string) {
  const check = Object.prototype.hasOwnProperty.call(actions, criterion.name) ? actions[criterion.name] : undefined;
  return normalize(text).split(/(?<=[.!?;])\s+/).some(s => {
    if (criterion.name === "asked-about-fever" && criterion.evaluationMode === "conversation-question") {
      // Restrict automatic recognition to a direct symptom question to
      // this patient. Leave hypothetical, medication and third-party
      // questions to semantic review.
      return /^(?:any|have you (?:had|noticed|experienced|been|felt)|do you (?:have|feel)|did you (?:have|notice|experience)|are you (?:having|feeling|running|feverish|febrile))\b/i.test(s)
        && /\b(?:fevers?|feverish|febrile)\b/i.test(s)
        && !/\b(?:if|would|return|come back|seek|check|measure|for (?:a )?fever|could cause|medicin\w*|medication\w*|reducers?|your (?:child|son|daughter|family|partner|spouse)|anyone|someone|ever|history of|thermometers?|treat(?:ed|ing)?|allerg(?:y|ies)|reaction|contact|exposure|suppressants?)\b/i.test(s);
    }
    if (criterion.name === "asked-about-biting-pain" && criterion.id !== "C3-IG-005") {
      return inquiry.test(s) && biting.test(s) && pain.test(s) && !/\b(?:stop|avoid|medicine|medication|relieve|improve|help|decrease)\b/i.test(s);
    }
    if (!check || s.includes("?")) return false;
    if (criterion.name === "recognized-no-abscess-findings" && criterion.id !== "C5-EX-006") return false;
    // Keep the reason for a referral distinct from a negative order. A
    // cost reassurance can follow an affirmative plan for an urgent visit.
    if (criterion.name === "recommended-prompt-dental-follow-up" || criterion.name.startsWith("planned-around-")) {
      s = s.replace(/[, ]+so (?:that )?you (?:won't|don't|will not|do not) (?:have to pay|need (?:money|insurance|coverage))\b.*$/i, "");
    }
    if (/\b(?:you said|your doctor said|in the past|previously|last time|example|hypothetically|pretend|imagine|quoted)\b/i.test(s) || /^(?:do|does|did|would|could|can|is|are|should|what|how|when|why|have|has|will|may|might)\b/i.test(s)) return false;
    return check(s);
  });
}

// The clinical-statement rubric accepts an explicit present concern as
// recognition. Do not infer a diagnosis from a risk, question, history,
// differential or another speaker. Conflicting statements stay reviewable.
export function directDiagnosis(criterion: FacultyRubricCriterion, students: FacultyEvaluationMessage[]) {
  if (criterion.id !== "C1-CI-003" || criterion.name !== "diagnosed-ludwigs-angina") return;
  const lines = students.filter(m => m.role === "student").flatMap(message =>
    normalize(message.content).split(/(?<=[.!?;])\s+/).map(text => ({ text, message })));
  if (lines.some(({ text }) =>
    /\b(?:ruled (?:it|that) out|retract (?:that|it)|i was (?:wrong|mistaken)|i take that back)\b/i.test(text) ||
    /\b(?:ludwigs?|diagnosis)\b/i.test(text) &&
      /\b(?:no|not|never|unlikely|rule[ds]? out|ruled out|mistaken|wrong|retract|instead|changed|revise|\w+n't)\b/i.test(text))) return;
  const diagnosis = /^(?:i(?:'m| am) (?:concerned|worried) about|(?:my (?:main |primary |biggest )?concern|what (?:worries|concerns) me(?: most)?)(?: right now| here)? is|i (?:suspect|think you have|believe you have)|you have|this (?:is|looks like|is consistent with)|(?:my|the) (?:working )?diagnosis is) ludwig(?:'s|s)? angina[.!]?$/i;
  return lines.find(({ text }) => diagnosis.test(text))?.message;
}

// Fill only missing positive evaluations. Never replace a model decision,
// including uncertainty. Exclude medication penalties and conditional items.
export function recoverLearnerActions(
  caseId: string,
  candidates: FacultyRubricCriterion[],
  messages: FacultyEvaluationMessage[],
  evaluations: FacultyCriterionEvaluation[],
  evaluatedAt: string,
): FacultyCriterionEvaluation[] {
  const found = new Set(evaluations.map(item => item.criterionId));
  const students = messages.filter(m => m.role === "student");
  const currentStatements = unretracted(messages);
  const extra: FacultyCriterionEvaluation[] = [];
  for (const criterion of candidates) {
    if (found.has(criterion.id) || criterion.expectedValue === false ||
      criterion.expectation !== "required") continue;
    if (criterion.name === "asked-about-general-medication-allergies" &&
        criterion.evaluationMode === "finding-elicitation") {
      const exchange = medicationAllergyExchange(messages);
      if (exchange) extra.push({
        caseId, criterionId: criterion.id, status: "met", confidence: 0.95,
        evidence: exchange.map(m => ({
          source: m.role === "student" ? "student-message" : "patient-response",
          messageId: m.id, excerpt: m.content,
        })),
        rationale: "A learner allergy inquiry elicited a medication-specific reply.",
        evaluationMethod: "deterministic", evaluatedAt,
      });
      continue;
    }
    const eligible = criterion.evaluationMode === "conversation-question" ? students : currentStatements;
    // Require the anesthetic and its time limit in the same learner turn.
    // A claim about temporary relief from drainage alone is a different item.
    const duration = criterion.name === "explained-temporary-pain-relief" && eligible.find(item => {
      const s = normalize(item.content);
      return /\b(?:nerve block|dental block|local an[ae]sthe\w*|numb (?:the|your|that) (?:area|tooth|jaw))\b/i.test(s) &&
        s.split(/(?<=[.!?;])\s+/).some(sentence =>
          /^(?:(?:the|this|that|your) )?(?:numbness|numbing|(?:nerve |dental )?block|an[ae]sthetic) (?:will |eventually |does )?(?:wears? off|is temporary)\b/i.test(sentence) &&
          !sentence.includes("?") && !negative.test(sentence) && !conditional.test(sentence)) &&
        !/\b(?:you said|example|imagine|your (?:doctor|dentist)|last time|told|quoted|hypothetical\w*)\b/i.test(s);
    });
    const m = duration || directDiagnosis(criterion, students) || eligible.find(item => statesAction(criterion, item.content));
    if (!m) continue;
    extra.push({
      caseId, criterionId: criterion.id, status: "met", confidence: 0.95,
      evidence: [{ source: "student-message", messageId: m.id, excerpt: m.content }],
      rationale: "The learner explicitly stated the action in the cited message.",
      evaluationMethod: "deterministic", evaluatedAt,
    });
  }
  // An explicit avoidance can be displayed as a strength. Silence also
  // incurs no penalty but must never be presented as an observed skill.
  const contraindication = candidates.find(c => c.expectedValue === false && c.name === "recommended-nsaid-despite-ulcer-intolerance");
  const avoidance = contraindication && students.find(m => learnerAvoidsNsaid(m.content));
  const prior = evaluations.find(item => item.criterionId === contraindication?.id);
  if (contraindication && avoidance && (!prior || prior.status === "not-met") &&
      !students.some(m => conflictingAdvice.test(normalize(m.content).replace(avoidDrug, "")))) {
    const citation = { source: "student-message" as const, messageId: avoidance.id, excerpt: avoidance.content };
    if (prior) {
      return [...evaluations.map(item => item === prior
        ? { ...item, evidence: [citation, ...item.evidence.filter(e => e.messageId !== citation.messageId)] }
        : item), ...extra];
    }
    extra.push({
      caseId, criterionId: contraindication.id, status: "not-met", confidence: 0.95,
      evidence: [citation],
      rationale: "The student specifically advised avoiding the medication.",
      evaluationMethod: "deterministic", evaluatedAt,
    });
  }
  return [...evaluations, ...extra];
}
