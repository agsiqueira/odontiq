import { medicationAllergyExchange } from "./criterionEvidence";
import type { FacultyEvaluationMessage as Message } from "./types";

export type Turn = { question: Message; reply?: Message; questions: string[]; answer: string };
export type Rule = { rationale: string; select: (turns: Turn[]) => Message[] | undefined };

const normalize = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
const sentences = (s: string) => s.split(/(?<=[.!?;])\s+/);
const inquiry = /^(?:(?:and|also|so|please)[, ]+)*(?:what|where|which|when|will|how|any|do|does|did|is|are|was|were|has|have|had|can|could|would|tell me|describe|show me|point to|ever|rate)\b/;
const advice = /\b(?:if you develop|return if|come back if|if you (?:notice|have)|do you know|i recommend|you should|we should|would you like me|let's|seek care|call us|did i ask|have i asked|did we discuss)\b/;
const aboutSomeoneElse = /\b(?:your (?:mother|father|child|partner|spouse|brother|sister)|family history)\b/;

export function turnsOf(messages: Message[]) {
  const turns: Turn[] = [];
  for (const [i, question] of messages.entries()) {
    if (question.role !== "student") continue;
    const reply = messages[i + 1]?.role === "patient" ? messages[i + 1] : undefined;
    const questions = sentences(normalize(question.content)).filter(s =>
      (inquiry.test(s) || s.endsWith("?")) && !advice.test(s) && !aboutSomeoneElse.test(s));
    turns.push({ question, reply, questions, answer: normalize(reply?.content ?? "") });
  }
  return turns;
}

export function cite(...turns: Turn[]) {
  return [...new Set(turns)].flatMap(t => t.reply ? [t.question, t.reply] : [t.question]);
}

export function first(turns: Turn[], predicate: (q: string, turn: Turn) => boolean) {
  const match = turns.find(t => t.questions.some(q => predicate(q, t)));
  return match && cite(match);
}

// Cases 3, 4 and 5 ask about penicillin OR medication allergy. Case 2
// separately requires an established penicillin status and never uses this rule.
export function allergy(turns: Turn[]) {
  const direct = first(turns, q =>
    /\b(?:medications?|medicines?|drugs?|meds|antibiotics?|penicillin|amoxicillin|ampicillin)\b/.test(q) &&
    /\b(?:allerg(?:ies|y|ic)|react(?:ed|ions?)?|hives|anaphylaxis)\b/.test(q) &&
    !/\b(?:for (?:your )?allergies|allergy (?:medicine|medication)|seasonal|pollen|food|latex|family|treat)\b/.test(q));
  if (direct) return direct;
  const broad = turns.find(t => t.reply && t.questions.length &&
    medicationAllergyExchange([t.question, t.reply]));
  return broad && cite(broad);
}

export function access(turns: Turn[]) {
  return first(turns, q =>
    /\b(?:dental (?:care|visit|treatment|appointment|follow[- ]?up|clinic)|dentist|free clinic|dental services)\b/.test(q) &&
    /\b(?:afford|pay for|access|able to|barriers?|transportation|trouble|difficulty|need a free clinic|can you|could you|can you get|can you make|would you be able|(?:can|could|able to) (?:get (?:you )?in|see you|fit you in)|how (?:soon|quickly))\b/.test(q) &&
    !/\b(?:last|previous|ago|before|past|did you|were you|what did|do you know|can you tell me (?:when|who|what)|recommend|prefer|would you like)\b/.test(q) &&
    !/\b(?:can|could) you (?:describe|explain|name|tell|remember|ask|recommend|give)\b/.test(q));
}

const medicine = /\b(?:medications?|medicines?|meds|painkillers?|pain relie(?:f|vers?)|ibuprofen|advil|motrin|tylenol|acetaminophen|antibiotics?|naproxen|aspirin)\b/;
const medicationAnswer = /\b(?:take|taking|taken|took|using|used|tried|on|no|none|don't take)\b/;
export function homeMedication(turns: Turn[]) {
  return first(turns, (q, t) => {
    // Remove allergy sub-questions before deciding whether the student
    // independently asked what the patient takes.
    const history = q.replace(/\b(?:drug|medication|medicine|antibiotic) allerg(?:y|ies)\b/g, "")
      .replace(/\b(?:allergic|reaction) to\b.*/g, "");
    if (/\b(?:are you allowed|after taking|planning on|would you|can you take|could you take|should|recommend|want to|prescribe|like to|planning to|going to|allergy medicine|for (?:your )?allergies|could help|would help)\b/.test(history)) return false;
    if (/\b(?:taken|tried|taking|using|take|use) (?:any|anything|something) (?:for|to (?:help|relieve))\b/.test(history)) return true;
    // A targeted question about prior pain relief can establish home
    // medication use when its immediate reply names the product.
    if (/\bwhat (?:did you|have you) (?:use(?:d)?|take|taken|try|tried) (?:at home )?(?:for|to relieve) (?:the |your |this )?(?:tooth|dental )?pain\b/.test(history) &&
        medicine.test(t.answer) && !uncertain.test(t.answer) &&
        !/\b(?:allerg\w*|suggested|recommended|prescribed|tomorrow|mother|father|child)\b/.test(t.answer)) return true;
    if (!medicine.test(history)) return false;
    if (/^(?:any|what|which) (?:medications?|meds|medicines?)(?: at home)?[?!.]?$/.test(history)) return true;
    if (/\b(?:taking|taken|tried|take|used|using|use|currently on|at home|already tried|current medications?)\b/.test(history)) return true;
    return /\b(?:what|which|any)\b/.test(history) && sentences(t.answer).some(a =>
      medicine.test(a) && medicationAnswer.test(a) && !/\ballerg\w*\b/.test(a));
  });
}

export const uncertain = /\b(?:unsure|not sure|maybe|possibly|do not (?:know|recall|remember)|don't (?:recall|remember)|don't know|can't tell|can't remember|might|guess|not certain)\b/;

const breathing = /\b(?:breath(?:e|ing)|short(?:ness)? of breath|dyspnea)\b/;
const swallowing = /\bswallow(?:ing)?\b/;
export const airwayTopics = [breathing, swallowing, /\bvoice\b/, /\b(?:trismus|open(?:ing)? wide|open\w* (?:my |your |the )?mouth)\b/];
const screenTopics = [
  /\b(?:fevers?|feverish|temperature)\b/,
  /\b(?:swell(?:ing)?|swollen|puffiness)\b/,
  /\b(?:drainage|pus|discharge|draining)\b/,
  breathing, swallowing,
];
const problem = /\b(?:difficult\w*|trouble|issues?|problems?|changes?|hard|unable|short(?:ness)?|dyspnea|trismus|can't|cannot)\b/;
const explicitDenial = /\b(?:no|none|never|without|haven't|hadn't|not|don't|hasn't|didn't|den(?:y|ies)|negative for)\b/;

export function negativeScreen(turns: Turn[], topics = screenTopics) {
  const evidence = new Map<RegExp, Turn>();
  for (const t of turns) {
    if (!t.reply) continue;
    const questions = t.questions.filter(q => !/\b(?:if|return|would you|know|medications?|for a fever|check your|watch for|seek)\b/.test(q));
    // Apply collective replies only when every question has the same
    // polarity. Positive ability and negative symptom questions may coexist
    // only with an explicit, unambiguous explanation ("no trouble ...").
    const allSymptoms = questions.length > 0 && questions.every(q =>
      !explicitDenial.test(q) && !/\b(?:can you|able to|normal|fine|without|as usual|no longer)\b/.test(q) &&
      (problem.test(q) || /\b(?:swelling|fever|chills?|pus|drainage|drooling|voice change)\b/.test(q)));
    const groupDenial = allSymptoms && /^(?:no(?:pe)?(?: to (?:both|all)|,? (?:all normal|none of (?:those|these)))?|none of (?:those|these))[.!]?$/.test(t.answer);
    const noTrouble = /^(?:yes,? )?no (?:trouble|difficulty|problems?) (?:with )?(?:any of )?(?:that|those|these)(?: and my voice is normal)?[.!]?$/.test(t.answer);
    const clauses = t.answer.split(/[.!?;]|\b(?:but|although|however|except|yet)\b|(?:,|\band\b)\s+(?=(?:i|my|there|it|now|some)\b)/);
    for (const topic of topics) {
      const airway = airwayTopics.includes(topic);
      const asked = questions.some(q => topic.test(q));
      if (asked && (groupDenial || (noTrouble && airway)) &&
          (!airway || noTrouble || questions.some(q => topic.test(q) && problem.test(q)))) {
        if (!evidence.has(topic)) evidence.set(topic, t);
        continue;
      }
      const mentions = clauses.filter(a => topic.test(a));
      // Do not borrow a denial from a different clause, ignore a later
      // correction, or resolve a mixed yes/no question on the patient's behalf.
      if (mentions.length) {
        const denied = mentions.every(a => {
          if (uncertain.test(a) || /\b(?:except|still|some|a little|a bit|do have|started|worse|developed|mild|severe|a swollen|can't|cannot|unable|not able|not normal(?:ly)?|not (?:okay|fine|well)|not (?:breathing|swallowing))\b/.test(a)) return false;
          if (airway && /\b(?:can|able to) breathe and swallow (?:water|fluids|liquids)\b/.test(a) &&
              !problem.test(a) && !/\b(?:but|only|barely|with pain|painfully|sometimes)\b/.test(a)) return true;
          if (topic === airwayTopics[3] && /\b(?:hurts? to open my mouth|opening my mouth hurts|painful to open my mouth)\b/.test(a) &&
              /\bbut i can(?: open (?:it|my mouth))?[.!]?$/.test(t.answer)) return true;
          if (topic === swallowing && /\bi (?:can|am able to) swallow (?:liquids|water|fluids)\b/.test(a) &&
              !/\b(?:only|trouble|difficulty|pain|hard|barely|sometimes)\b/.test(a)) return true;
          if (airway && /\b(?:normal(?:ly)?|fine|easily|well|okay|ok|without (?:difficulty|trouble|problems?))\b/.test(a)) return true;
          if (airway && /\b(?:voice (?:has not|hasn't|never) changed|no (?:change (?:to|in) (?:my )?voice|trismus))\b/.test(a)) return true;
          const prefix = a.slice(0, a.search(topic));
          return explicitDenial.test(prefix) && (!airway || problem.test(a));
        });
        if (!denied) {
          if (asked || evidence.has(topic)) return;
          continue;
        }
        if (asked && !evidence.has(topic)) evidence.set(topic, t);
      } else if (asked && /^(?:no|nope|none|none of (?:those|these))[.!]?$/.test(t.answer) &&
          questions.length === 1 && !explicitDenial.test(questions[0]) &&
          (!airway || problem.test(questions[0])) &&
          !/\b(?:can you|able to|normal|fine|without)\b/.test(questions[0])) {
        if (!evidence.has(topic)) evidence.set(topic, t);
      }
    }
  }
  if (evidence.size !== topics.length) return;
  const selected = new Set(evidence.values());
  return cite(...turns.filter(t => selected.has(t)));
}
