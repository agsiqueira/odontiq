import { medicationAllergyExchange } from "./criterionEvidence";
import { spontaneousOrNightPain } from "./painHistory";
import type { FacultyEvaluationMessage as Message } from "./types";

type Turn = { question: Message; reply?: Message; questions: string[]; answer: string };
type Rule = { rationale: string; select: (turns: Turn[]) => Message[] | undefined };

const normalize = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
const sentences = (s: string) => s.split(/(?<=[.!?;])\s+/);
const inquiry = /^(?:(?:and|also|so|please)[, ]+)*(?:what|where|which|when|will|how|any|do|does|did|is|are|was|were|has|have|had|can|could|would|tell me|describe)\b/;
const advice = /\b(?:if you develop|return if|come back|i recommend|you should|we should|would you like me|let's|seek care|call us|did i ask|have i asked|did we discuss)\b/;
const aboutSomeoneElse = /\b(?:your (?:mother|father|child|partner|spouse|brother|sister)|family history)\b/;

function turnsOf(messages: Message[]) {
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

function cite(...turns: Turn[]) {
  return [...new Set(turns)].flatMap(t => t.reply ? [t.question, t.reply] : [t.question]);
}

function first(turns: Turn[], predicate: (q: string, turn: Turn) => boolean) {
  const match = turns.find(t => t.questions.some(q => predicate(q, t)));
  return match && cite(match);
}

// C5-IG-002 is a question about penicillin OR medication allergy. Case 2
// separately requires an established penicillin status and never uses this rule.
function allergy(turns: Turn[]) {
  const direct = first(turns, q =>
    /\b(?:medications?|medicines?|drugs?|meds|antibiotics?|penicillin|amoxicillin|ampicillin)\b/.test(q) &&
    /\b(?:allerg(?:ies|y|ic)|reactions?|hives|anaphylaxis)\b/.test(q) &&
    !/\b(?:for (?:your )?allergies|allergy (?:medicine|medication)|seasonal|pollen|food|latex|family|treat)\b/.test(q));
  if (direct) return direct;
  const broad = turns.find(t => t.reply && t.questions.length &&
    medicationAllergyExchange([t.question, t.reply]));
  return broad && cite(broad);
}

function access(turns: Turn[]) {
  return first(turns, q =>
    /\b(?:dental (?:care|visit|treatment|appointment|follow[- ]?up|clinic)|dentist|free clinic|dental services)\b/.test(q) &&
    /\b(?:afford|pay for|access|able to|barriers?|transportation|trouble|difficulty|need a free clinic|can you|could you|can you get|can you make|would you be able)\b/.test(q) &&
    !/\b(?:last|previous|ago|before|past|did you|were you|what did|do you know|can you tell me (?:when|who|what)|recommend|prefer|would you like)\b/.test(q) &&
    !/\b(?:can|could) you (?:describe|explain|name|tell|remember|ask|recommend|give)\b/.test(q));
}

const medicine = /\b(?:medications?|medicines?|meds|painkillers?|pain relie(?:f|vers?)|ibuprofen|advil|motrin|tylenol|acetaminophen|antibiotics?|naproxen|aspirin)\b/;
const medicationAnswer = /\b(?:take|taking|taken|took|using|used|tried|on|no|none|don't take)\b/;
function homeMedication(turns: Turn[]) {
  return first(turns, (q, t) => {
    // Remove allergy sub-questions before deciding whether the student
    // independently asked what the patient takes.
    const history = q.replace(/\b(?:drug|medication|medicine|antibiotic) allerg(?:y|ies)\b/g, "")
      .replace(/\b(?:allergic|reaction) to\b.*/g, "");
    if (/\b(?:are you allowed|after taking|planning on|would you|can you take|could you take|should|recommend|want to|prescribe|like to|planning to|going to|allergy medicine|for (?:your )?allergies|could help|would help)\b/.test(history)) return false;
    if (/\b(?:taken|tried|taking|using|take|use) (?:any|anything|something) (?:for|to (?:help|relieve))\b/.test(history)) return true;
    if (!medicine.test(history)) return false;
    if (/^(?:any|what|which) (?:medications?|meds|medicines?)(?: at home)?[?!.]?$/.test(history)) return true;
    if (/\b(?:taking|taken|tried|take|used|using|use|currently on|at home|already tried|current medications?)\b/.test(history)) return true;
    return /\b(?:what|which|any)\b/.test(history) && sentences(t.answer).some(a =>
      medicine.test(a) && medicationAnswer.test(a) && !/\ballerg\w*\b/.test(a));
  });
}

const cold = /\b(?:cold|iced?|icy|chilled|cool drinks?)\b/;
const persistence = /\b(?:how long|how many (?:minutes|seconds)|linger\w*|persist\w*|lasts?|immediately|right away|go away|goes away|stops?|continues?|still (?:hurt|ache)|longer)\b/;
const differentTopic = /\b(?:hot|heat|biting|chewing|fever|medicine|medication|antibiotics?|swelling|headache|cold sore|common cold|flu|sleep|cough|had a cold)\b/;
function lingering(turns: Turn[]) {
  for (const [i, t] of turns.entries()) {
    for (const q of t.questions) {
      if (!persistence.test(q) || differentTopic.test(q) || /\b(?:last time|last visit|how long (?:have|has) .* (?:sensitive|sensitivity)|avoid|keep drinking)\b/.test(q)) continue;
      if (cold.test(q) && !/\b(?:your|a|the common) cold\b/.test(q) &&
          /\b(?:after|linger\w*|persist\w*|removed|gone|stop\w*|lasts?|go away|right away|immediately|continues?)\b/.test(q)) return cite(t);
      // A short follow-up must refer to the immediately preceding cold
      // question. A reply alone, or a distant cold question, is insufficient.
      const prior = turns[i - 1];
      if (!prior?.reply || cold.test(q) || !/\b(?:it|that|then|afterwards?|pain|hurt\w*|ache\w*)\b/.test(q)) continue;
      if (!prior.questions.some(s => cold.test(s) && !differentTopic.test(s) &&
          /\b(?:pain|sensitive|trigger\w*|hurt\w*|bother\w*|react\w*|worse|ache\w*|feel|sensitivity|how about|what about)\b/.test(s)) ||
          differentTopic.test(prior.answer) || /^(?:no|nope)\b|\b(?:doesn't|does not|never|not sure|no pain)\b/.test(prior.answer)) continue;
      if (/\b(?:yes|hurts?|pain|worse|sensitive|aches?|intensif\w*)\b/.test(prior.answer) &&
          /\b(?:after|then|lasts?|linger\w*|persist\w*|go away|stops?|continues?)\b/.test(q)) return cite(prior, t);
    }
  }
}

const location = /\b(?:where|which (?:side|tooth|area|part)|what (?:side|tooth|area|part)|locat\w*|point to|lower[- ]left|left[- ]lower)\b/;
const duration = /\b(?:how long|when (?:did|has|was)|how many days|since when|started|begin|onset|(?:4|four) days?)\b/;
const otherHistory = /\b(?:swelling|fever|headache|medicine|medication|dentist|last visit|surgery|cold|chewing|sleep|insurance|live|work)\b/;
const lowerLeft = /\b(?:(?:lower|bottom|mandibular)[- ](?:on the )?left|left[- ](?:lower|bottom|mandibular)|left (?:side of (?:the |my )?)?(?:lower|bottom) jaw)\b/;
const fourDays = /\b(?:4|four)[- ]days?\b/;
const uncertain = /\b(?:unsure|not sure|maybe|possibly|don't know|can't tell|can't remember|might|guess|not certain)\b/;
const nonFinding = /\b(?:not|never|no|\w+n't|used to|instead of|rather than|my (?:child|mother|father))\b/;
function course(turns: Turn[]) {
  function elicited(topic: RegExp, finding: RegExp) {
    return turns.find(t => t.questions.some(q => topic.test(q) && !otherHistory.test(q)) &&
      t.answer.split(/[.,;!?]|\bbut\b/).some(a =>
        finding.test(a) && !nonFinding.test(a) && !uncertain.test(a) && !otherHistory.test(a) &&
        !/\b(?:more than|less than|or (?:five|5)|upper|right side|lasts? for|in (?:four|4) days|since childhood)\b/.test(a)));
  }
  const where = elicited(location, lowerLeft);
  const when = elicited(duration, fourDays);
  if (where && when) return cite(...turns.filter(t => t === where || t === when));
}

const screenTopics = [
  /\b(?:fevers?|feverish|temperature)\b/,
  /\b(?:swell(?:ing)?|swollen|puffiness)\b/,
  /\b(?:drainage|pus|discharge|draining)\b/,
  /\b(?:breath(?:e|ing)|shortness of breath)\b/,
  /\bswallow(?:ing)?\b/,
];
const problem = /\b(?:difficult\w*|trouble|issues?|problems?|changes?|hard|unable|shortness|can't|cannot)\b/;
const explicitDenial = /\b(?:no|none|never|without|haven't|hadn't|not|don't|hasn't|didn't|den(?:y|ies)|negative for)\b/;

function negativeScreen(turns: Turn[]) {
  const evidence = new Map<RegExp, Turn>();
  for (const t of turns) {
    if (!t.reply) continue;
    const questions = t.questions.filter(q => !/\b(?:if|return|would you|know|medications?|for a fever|check your|watch for|seek)\b/.test(q));
    const clauses = t.answer.split(/[.!?;]|\b(?:but|although|however|except|yet)\b|(?:,|\band\b)\s+(?=(?:i|my|there|it|now|some)\b)/);
    for (const [index, topic] of screenTopics.entries()) {
      const asked = questions.some(q => topic.test(q));
      const mentions = clauses.filter(a => topic.test(a));
      // Do not borrow a denial from a different clause, ignore a later
      // correction, or resolve a mixed yes/no question on the patient's behalf.
      if (mentions.length) {
        const denied = mentions.every(a => {
          if (uncertain.test(a) || /\b(?:except|still|some|a little|a bit|do have|started|worse|developed|mild|severe|a swollen|can't|cannot|unable|not able|not normal|not (?:breathing|swallowing))\b/.test(a)) return false;
          if (index >= 3 && /\b(?:normally|fine|easily|well|okay|ok|without (?:difficulty|trouble|problems?))\b/.test(a)) return true;
          const prefix = a.slice(0, a.search(topic));
          return explicitDenial.test(prefix) && (index < 3 || problem.test(a));
        });
        if (!denied) {
          if (asked || evidence.has(topic)) return;
          continue;
        }
        if (asked && !evidence.has(topic)) evidence.set(topic, t);
      } else if (asked && /^(?:no|nope|none|none of (?:those|these))[.!]?$/.test(t.answer) &&
          questions.length === 1 && !explicitDenial.test(questions[0]) &&
          (index < 3 || problem.test(questions[0])) &&
          !/\b(?:can you|able to|normal|fine|without)\b/.test(questions[0])) {
        if (!evidence.has(topic)) evidence.set(topic, t);
      }
    }
  }
  if (evidence.size !== screenTopics.length) return;
  const selected = new Set(evidence.values());
  return cite(...turns.filter(t => selected.has(t)));
}

// Use the authored case criteria, never a transcript index, patient name,
// checklist flag or score target. Each rule returns only the relevant messages.
const history = new Map<string, Rule>([
  ["C5-IG-002", { select: allergy, rationale: "The student asked about penicillin or medication allergies." }],
  ["C5-IG-004", { select: lingering, rationale: "The student asked how long symptoms continue after cold exposure." }],
  ["C5-IG-006", { select: homeMedication, rationale: "The student asked about medication use before the visit." }],
  ["C5-IG-007", { select: course, rationale: "The student elicited the lower-left location and four-day course." }],
  ["C5-IG-010", { select: negativeScreen, rationale: "The student elicited negative responses about fever, swelling, drainage, breathing and swallowing." }],
  ["C5-PC-004", { select: access, rationale: "The student assessed whether the patient could obtain or afford dental follow-up." }],
  ["C5-CF-004", {
    select: turns => {
      const pair = turns.find(t => t.reply && spontaneousOrNightPain({ question: t.question, reply: t.reply }));
      return pair && cite(pair);
    },
    rationale: "The student elicited spontaneous pain or nighttime pain, as accepted by this item.",
  }],
]);

export function caseFiveHistory(id: string, messages: Message[]) {
  const rule = history.get(id);
  if (!rule) return;
  return { rationale: rule.rationale, evidence: rule.select(turnsOf(messages)) ?? [] };
}
