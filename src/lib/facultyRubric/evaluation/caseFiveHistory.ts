import { access, allergy, cite, homeMedication, negativeScreen, turnsOf, uncertain, type Rule, type Turn } from "./historyTurns";
import { spontaneousOrNightPain, supportsPainHistory } from "./painHistory";
import type { FacultyEvaluationMessage as Message } from "./types";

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
  if (id === "C5-IG-009") {
    const turn = turnsOf(messages).find(t => t.reply && t.questions.length > 0 &&
      /\b(?:at night|in the night|overnight|nighttime|wakes? me)\b/.test(t.answer) &&
      supportsPainHistory("elicited-spontaneous-nocturnal-pain", messages, [t.question], [t.reply.id]));
    if (turn) return { evidence: cite(turn), rationale: "The patient confirmed unprovoked pain and disrupted sleep in response to the learner's questions." };
  }
  const rule = history.get(id);
  if (!rule) return;
  return { rationale: rule.rationale, evidence: rule.select(turnsOf(messages)) ?? [] };
}
