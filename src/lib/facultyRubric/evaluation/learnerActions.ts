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
const avoidDrug = /\b(?:avoid|do not (?:take|use|give|recommend)|don't (?:take|use|give|recommend)|should not (?:take|use)|shouldn't (?:take|use)|stop taking|recommend against)\s+(?:any |taking |using |giving )?(?:ibuprofen|advil|motrin|nsaids?|naproxen|aleve|ketorolac|toradol|diclofenac|celecoxib|celebrex)\b/i;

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
  /\b(?:urgent(?:ly)?|prompt(?:ly)?|today|soon|immediately|within (?:24|48|72) hours)\b/i.test(s)
  && /\b(?:dentist|dental|clinic)\b/i.test(s)
  && /\b(?:arrange|refer|schedule|find|see|visit|go to|follow[- ]?up)\b/i.test(s);
const affordableCare = direct(s => plan.test(s) && promptDentalCare(s)
  && /\b(?:sliding[- ]scale|low[- ]cost|free|reduced[- ]fee|affordable)\b/i.test(s));
const safetyNet: Action = s =>
  /^(?:please |you (?:should|must|need to) )?(?:return|come back|seek (?:emergency|urgent|immediate) (?:care|help))\b.{0,32}\b(?:if|for|with|should)\b/i.test(s)
  && /\b(?:swelling|fever|drainage)\b/i.test(s)
  && /\b(?:breath(?:e|ing)|swallow(?:ing)?|drooling|voice changes?)\b/i.test(s)
  && !negative.test(s);

const actions: Record<string, Action> = {
  "recognized-impending-airway-compromise": s =>
    /\b(?:swelling|infection|this) (?:could|can|may|will|might) (?:block|obstruct|close|compromise) (?:your |the )?airway\b/i.test(s)
    && !negative.test(s) && !/\bif\b/i.test(s),
  "recognized-emergency-urgency": s => /^(?:this|it|that) (?:is|'s) (?:an? )?(?:medical |dental )?emergency\b/i.test(s)
    && !negative.test(s),
  "recommended-admission": recommends(/\b(?:(?:(?:hospital|inpatient) )?admission|admit you|be admitted)\b/i),
  "recommended-iv-antibiotics": recommends(/\b(?:iv|intravenous) antibiotics?\b/i),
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
      return inquiry.test(s) && /\b(?:fevers?|feverish|febrile)\b/i.test(s)
        && !/\b(?:if|return|come back|seek|check your|measure your|for (?:a )?fever|could cause)\b/i.test(s);
    }
    if (criterion.name === "asked-about-biting-pain") {
      return inquiry.test(s) && biting.test(s) && pain.test(s) && !/\b(?:stop|avoid|medicine|medication|relieve|improve|help|decrease)\b/i.test(s);
    }
    if (!check || s.includes("?")) return false;
    if (/\b(?:you said|your doctor said|in the past|previously|last time|example|hypothetically|pretend|imagine|quoted)\b/i.test(s) || /^(?:do|does|did|would|could|can|is|are|should|what|how|when|why|have|has|will|may|might)\b/i.test(s)) return false;
    return check(s);
  });
}

// A general allergy inquiry can elicit medication history, but only the
// immediately following patient reply can establish that specific finding.
function medicationAllergyExchange(messages: FacultyEvaluationMessage[]) {
  const index = messages.findIndex((question, i) => {
    const answer = messages[i + 1];
    if (question.role !== "student" || answer?.role !== "patient") return false;
    const q = normalize(question.content);
    if (!inquiry.test(q) || !/\b(?:allergies|allergic|allergy)\b/i.test(q) ||
        /\b(?:food|foods|seasonal|environmental|pollen|if|history of reactions to food)\b/i.test(q)) return false;
    return /\b(?:(?:medication|drug) allergies|allergic to (?:any )?(?:drugs|medications|medicines|penicillin)|penicillin (?:gives|causes|makes)|hives (?:from|with|after) (?:taking )?penicillin)\b/i.test(answer.content)
      && !/\b(?:unsure|not sure|don't know|don't remember)\b/i.test(normalize(answer.content));
  });
  return index < 0 ? undefined : messages.slice(index, index + 2);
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
    const m = students.find(item => statesAction(criterion, item.content));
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
