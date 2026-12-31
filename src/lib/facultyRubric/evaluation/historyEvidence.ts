import { currentPain, painQuestion } from "./painQuestions";
import { caseFiveHistory } from "./caseFiveHistory";
import {
  access, airwayTopics, allergy as medicationAllergy, cite, first, homeMedication, negativeScreen, turnsOf, uncertain,
  type Rule, type Turn,
} from "./historyTurns";
import type { FacultyEvaluationMessage as Message } from "./types";

// Match findings to the answer to the learner's question, never the opening
// complaint or an unrelated answer. Keep a denial scoped to its own clause.
const denied = /\b(?:no|not|never|none|without|wouldn't|won't|doesn't|don't|didn't|haven't|hasn't|isn't|wasn't|aren't|den(?:y|ies)|used to|my (?:mother|father|child|partner))\b/;
const clauses = (answer: string) => answer.split(/[.!?;]|\b(?:but|although|however|except|yet)\b|(?:,|\band\b)\s+(?=(?:i|my|it|now|there)\b)/);
function confirmed(answer: string, finding: RegExp) {
  const relevant = clauses(answer).filter(a => finding.test(a));
  return relevant.length > 0 && relevant.every(a => !uncertain.test(a) && !denied.test(a));
}

// A short yes/no can resolve a single unambiguous question. Never assign
// polarity to all the symptoms in a compound question.
function polarReply(q: string, t: Turn, symptom: RegExp, ability?: RegExp) {
  if (t.questions.length !== 1 || /\b(?:and|or|not|no|without|\w+n't|if)\b|^(?:why|when|where|which|what|how)\b|,/.test(q)) return false;
  if (ability?.test(q)) return /^(?:no|nope|i can't|i cannot)[.!]?$/.test(t.answer);
  return symptom.test(q) && /^(?:yes|yeah|yep|i do|i am|i have)[.!]?$/.test(t.answer);
}

function finding(topic: RegExp, answer: RegExp, symptom?: RegExp, ability?: RegExp): Rule["select"] {
  return turns => first(turns, (q, t) => topic.test(q) &&
    (confirmed(t.answer, answer) || (symptom !== undefined && polarReply(q, t, symptom, ability))));
}

const breathing = /\b(?:breath(?:e|ing|less(?:ness)?)?|dyspnea|airways?|short of air|winded)\b/;
const position = /\b(?:(?:lie|lying|lay|laying) (?:down|back|flat|on your back)|supine|flat on your back|orthopnea)\b/;
const breathProblem = /\b(?:short(?:ness)? of breath|trouble breathing|difficulty breathing|breathless|dyspnea|choking|(?:can't|cannot|hard to|difficult to) breathe|breathing.{0,32}(?:strange|noisy|hard|worse|difficult)|(?:noisy|labored) breathing|block\w* (?:my |the )?airways?)\b/;

function positional(turns: Turn[]) {
  for (const [i, t] of turns.entries()) {
    if (t.questions.some(q => position.test(q) && breathing.test(q) &&
        polarReply(q, t, /\b(?:worse|harder|short of breath|breathless)\b/))) return cite(t);
    if (!t.questions.some(q => position.test(q)) ||
        !confirmed(t.answer, /\b(?:worse|harder|block\w*|chok\w*|short of breath|can't breathe|cannot breathe|breathless)\b/)) continue;
    if (t.questions.some(q => position.test(q) && breathing.test(q)) &&
        (confirmed(t.answer, breathProblem) || /^(?:yes[, ]+)?it(?:'s| gets) worse\b/.test(t.answer))) return cite(t);
    const prior = turns[i - 1];
    if (prior?.reply && prior.questions.some(q => breathing.test(q)) &&
        confirmed(prior.answer, breathProblem) && !/\b(?:pain|swelling|swallow\w*|tooth)\b/.test(t.questions.join(" ")) &&
        (confirmed(t.answer, breathProblem) || /^(?:yes[, ]+)?it(?:'s| gets) worse\b/.test(t.answer))) return cite(prior, t);
  }
}

const drool = finding(/\b(?:drool\w*|saliva|secretions?)\b/,
  /\b(?:drool\w*|(?:can't|cannot|unable to|trouble|difficulty) (?:swallow\w*|handl\w*|manag\w*) (?:my )?(?:saliva|secretions?))\b/, /\b(?:drool\w*|trouble|difficulty)\b/);

const penicillin = /\b(?:penicillin|amoxicillin|ampicillin|augmentin)\b/;
const allergy = /\b(?:allerg(?:ic|ies|y)|react(?:ed|ing|ions?)?|hives|anaphylaxis)\b/;
function allergyQuestion(q: string) {
  return allergy.test(q) && !/\b(?:seasonal|pets?|food|pollen|latex|for (?:your )?allergies|allergy (?:medicine|medication)|if|prescribe)\b/.test(q);
}
function penicillinStatus(turns: Turn[]) {
  return first(turns, (q, t) => {
    if (!allergyQuestion(q) || uncertain.test(t.answer)) return false;
    if (penicillin.test(q) && t.questions.length === 1 && /^(?:yes|no|nope|none|i am|i am not|i'm not)[.!]?$/.test(t.answer) &&
        !/\b(?:and|or|what|which|when|why|how)\b|,/.test(q)) return true;
    if (penicillin.test(q) && t.questions.length === 1 && !/\b(?:and|or|also|if|other)\b|,/.test(q) &&
        /^(?:(?:yes|no)[, ]+)?i(?:'m| am) (?:not )?allergic to (?:it|that)[.!]?$/.test(t.answer)) return true;
    return clauses(t.answer).some(a => penicillin.test(a) &&
      /\b(?:allergic to|allergy to|penicillin allergy|reaction to|tolerate|hives|rash|anaphylaxis)\b/.test(a) &&
      !/\b(?:family|mother|father|child|heard|ask|wonder|test|if|whether)\b/.test(a));
  });
}

const chills = /\b(?:chills?|shivering)\b/;
const weak = /\b(?:weak(?:ness)?|fatigued?|tired\w*|exhaust\w*|run[- ]down|low energy)\b/;
const timeline = /\b(?:how (?:long|many days)|when (?:did|was)|since when|start\w*|beg[ai]n|onset|over the (?:last|past) week|(?:seven|7) days?|a week)\b/;
const tooth = /\b(?:teeth|tooth\w*|molar|hurts?|hurt\w*|pain\w*|ache\w*)\b/;
function firstWeek(turns: Turn[]) {
  return first(turns, (q, t) => timeline.test(q) && !/\b(?:swelling|fever|antibiotics?|medications?)\b/.test(q) &&
    (tooth.test(q) || tooth.test(t.answer) || t.questions.some(s => tooth.test(s)) && /\b(?:it|this|that)\b/.test(q)) && confirmed(t.answer, /\b(?:(?:seven|7)[- ]days?|(?:one|a|1) week)\b/));
}

function systemic(turns: Turn[]) {
  const a = turns.find(t => t.questions.some(q => chills.test(q)) && confirmed(t.answer, chills));
  const b = turns.find(t => t.questions.some(q => weak.test(q)) && confirmed(t.answer, weak));
  if (a && b) return cite(...turns.filter(t => t === a || t === b));
}

// "Does it travel?" needs a pain referent. Do not skip an intervening topic.
function radiation(turns: Turn[]) {
  for (const [i, t] of turns.entries()) {
    const question = t.questions.find(q => /\b(?:radiat\w*|spread\w*|travel\w*|go(?:es)? (?:to|into|anywhere|somewhere)|shoot\w*|anywhere else)\b/.test(q));
    if (!question || /\b(?:swelling|transport|clinic|dentist)\b/.test(question) ||
        !confirmed(t.answer, /\bright ear\b/)) continue;
    if (tooth.test(question)) return cite(t);
    const prior = turns[i - 1];
    if (prior?.reply && prior.questions.some(q => tooth.test(q)) && tooth.test(prior.answer)) return cite(prior, t);
  }
}

const nsaid = /\b(?:ibuprofen|advil|motrin|nsaids?|naproxen|aleve)\b/;
function intolerance(turns: Turn[]) {
  const ulcer = turns.find(t => t.questions.some(q => /\b(?:ulcers?|medical (?:history|problems?|conditions?)|health (?:problems?|issues?|conditions?)|stomach problems?)\b/.test(q)) &&
    confirmed(t.answer, /\bulcers?\b/));
  if (!ulcer) return;
  const issue = turns.find(t => t.questions.some(q => nsaid.test(q) && !/\b(?:recommend|should|prescribe|would you like|avoid)\b/.test(q)) &&
    clauses(t.answer).some(a => nsaid.test(a) && !uncertain.test(a) && !denied.test(a) &&
      /\b(?:upset\w*|bother\w*|irritat\w*|hurts?|pain|intoleran\w*|can't tolerate)\b/.test(a) &&
      /\b(?:stomach|ulcers?|gastric|intoleran\w*|can't tolerate)\b/.test(a)));
  if (issue) return cite(...turns.filter(t => t === ulcer || t === issue));
}

function returnedPain(turns: Turn[]) {
  const sequence = turns.find(t => t.questions.some(q => tooth.test(q)) && t.questions.some(q =>
    /\b(?:stop\w*|went away|go away|goes away|come back|return\w*|course|progress\w*|(?:pain|ache) (?:been )?like over|changed? (?:over|since))\b/.test(q)) &&
    clauses(t.answer).some(a => !denied.test(a) && !uncertain.test(a) &&
      /\b(?:stopped|went away|resolved|subsided|disappeared)\b.{0,55}\b(?:returned|came back|recurred|started again)\b/.test(a)));
  const duration = turns.find(t => t.questions.some(q => timeline.test(q) && (tooth.test(q) || /\b(?:back|return\w*|start\w*)\b/.test(q))) &&
    clauses(t.answer).some(a => /\b(?:5|five)[- ]days?\b/.test(a) && /\b(?:pain|back|return\w*|hurt\w*)\b/.test(a) &&
      !denied.test(a) && !uncertain.test(a)));
  if (sequence && duration) return cite(...turns.filter(t => t === sequence || t === duration));
}

function hives(turns: Turn[]) {
  return first(turns, (q, t) => allergyQuestion(q) && clauses(t.answer.replace(
    /\bpenicillin[.!] (?:it|that) (?:gives|gave|causes|caused) me\b/g, "penicillin gives me",
  )).some(a =>
    penicillin.test(a) && /\bhives\b/.test(a) && !denied.test(a) && !uncertain.test(a) &&
    !/\b(?:amoxicillin|ampicillin|augmentin|aspirin|sulfa|ibuprofen|food|latex|pollen)\b/.test(a)));
}

const swelling = /\b(?:swelling|swollen|puffiness|puffy)\b/;
function bilateral(turns: Turn[]) {
  return first(turns, (q, t) => swelling.test(q) &&
    !/\b(?:legs?|feet|foot|ankles?|hands?|eyes?|arms?)\b/.test(q) && clauses(t.answer).some(a =>
    !denied.test(a) && !uncertain.test(a) && /\b(?:bilateral(?:ly)?|both sides|both the left and right)\b/.test(a) &&
    /\b(?:submandibular|(?:under|below|beneath|underneath) (?:my |the )?(?:lower )?jaw)\b/.test(a)));
}

function dentalCourse(turns: Turn[]) {
  const focus = turns.find(t => t.questions.some(q => tooth.test(q) && /\b(?:where|which|what (?:tooth|side)|location)\b/.test(q)) &&
    confirmed(t.answer, /\b(?:(?:back )?(?:tooth|molar) (?:on (?:the |my )?)?(?:bottom|lower) left|(?:left[- ](?:mandibular|lower)|(?:mandibular|lower)[- ]left) (?:back )?(?:tooth|molar))\b/));
  if (!focus) return;
  for (const [i, t] of turns.entries()) {
    if (!confirmed(t.answer, /\b(?:worse|worsening|getting bigger|spreading|growing|increased|(?:came on|grew|spread) (?:very )?(?:fast|quickly|rapidly))\b/)) continue;
    const progression = /\b(?:how (?:fast|quickly)|spread\w*|worse\w*|chang\w*|grow\w*|progress\w*|bigger)\b/;
    const direct = t.questions.some(q => swelling.test(q) && progression.test(q));
    const prior = turns[i - 1];
    const followup = prior?.questions.some(q => swelling.test(q)) && prior.reply && !uncertain.test(prior.answer) &&
      t.questions.some(q => progression.test(q) && /\b(?:it|that|this)\b/.test(q)) && swelling.test(t.answer);
    if (direct || followup) return cite(...turns.filter(v => v === focus || v === t || (!direct && v === prior)));
  }
}

// Asking about breathing and swallowing is distinct from eliciting a negative
// screen. An affirmative response can support the inquiry but never the denial.
function airwayInquiry(turns: Turn[]) {
  const parts = airwayTopics.slice(0, 2).map(topic => turns.find(t =>
    t.questions.some(q => topic.test(q) && !/\b(?:if|return|watch for|seek)\b/.test(q)) &&
    !uncertain.test(t.answer) && (topic.test(t.answer) || /^(?:yes|no|none)[.!]?$/.test(t.answer))));
  if (parts.every(Boolean)) return cite(...turns.filter(t => parts.includes(t)));
}

function airwayNegatives(turns: Turn[]) {
  const required = airwayTopics.slice(0, 2);
  // When additional red flags are raised, do not ignore a contradictory
  // response or turn an unanswered question into a denial.
  for (const topic of [...airwayTopics.slice(2), /\bdrool\w*\b/]) {
    if (turns.some(t => t.questions.some(q => topic.test(q)) || topic.test(t.answer))) required.push(topic);
  }
  return negativeScreen(turns, required);
}

// Eliciting gum swelling alone is not enough to diagnose an intraoral
// abscess. Require a confirming finding from the learner or an explicit
// answer about the abscess itself.
function oralAbscess(turns: Turn[]) {
  const location = /\b(?:intra[- ]?oral|inside (?:the |your |my )?mouth|gum\w*|gingiva\w*)\b/;
  const collection = /\b(?:abscess|pocket of pus)\b/;
  // Direct examination also establishes the finding without a patient reply.
  const examined = turns.find(t => t.question.content.toLowerCase().split(/(?<=[.!?;])\s+/).some(s =>
    /\b(?:on exam\w*|i (?:can )?(?:see|find|observe)|the exam\w* (?:shows|reveals))\b/.test(s) &&
    location.test(s) && collection.test(s) && !s.includes("?") && !denied.test(s) && !uncertain.test(s) &&
    !/\b(?:if|possible|could|would|history|reported|said|imagine|suspect|rule\w* out)\b/.test(s)));
  if (examined) return [examined.question];
  for (const [i, t] of turns.entries()) {
    if (!t.questions.some(q => (location.test(q) || collection.test(q)) &&
        /\b(?:swelling|swollen|lump|bump|pus|abscess|drainage)\b/.test(q)) ||
        !location.test(t.answer) || uncertain.test(t.answer) || denied.test(t.answer)) continue;
    if (collection.test(t.answer)) return cite(t);
    if (!/\b(?:swelling|swollen|lump|bump|pus)\b/.test(t.answer)) continue;
    const finding = turns.slice(i + 1).find(v => v.question.content.toLowerCase().split(/(?<=[.!?;])\s+/).some(s =>
      !s.includes("?") && !denied.test(s) && !uncertain.test(s) &&
      !/\b(?:if|possible|could|might|reported|said|suggested|history|suspect|check for|ruled out)\b/.test(s) &&
      /\b(?:there's|there is|you have|i (?:can )?see|the exam shows)\b/.test(s) && collection.test(s) && location.test(s)));
    if (finding) return [...cite(t), finding.question];
  }
}

function accessAndPreference(turns: Turn[]) {
  const barrier = turns.find(t => t.questions.some(q =>
    /\b(?:dentist|dental (?:visit|insurance|care)|insurance|coverage|costs?)\b/.test(q)) &&
    !uncertain.test(t.answer) && /\b(?:no (?:dental )?insurance|uninsured|(?:don't|do not) have (?:dental )?insurance|cannot afford|can't afford)\b/.test(t.answer));
  const goal = turns.find(t => t.questions.some(q =>
    /\b(?:keep|save|preserve)\b.{0,24}\b(?:tooth|it)\b/.test(q)) &&
    !uncertain.test(t.answer) && !denied.test(t.answer) &&
    /\b(?:save|keep|preserve) (?:my |this |the |that )?(?:tooth|it)\b/.test(t.answer));
  if (barrier && goal) return cite(...turns.filter(t => t === barrier || t === goal));
}

const rules = new Map<string, Rule>();
function register(ids: string[], select: Rule["select"], rationale: string) {
  for (const id of ids) rules.set(id, { select, rationale });
}

register(["C1-CF-002"], bilateral, "The student asked about swelling and elicited that both sides under the jaw were affected.");
register(["C1-IG-010"], dentalCourse, "The student elicited the dental source and the progression of swelling.");
register(["C2-IG-009"], airwayInquiry, "The student assessed breathing and swallowing and received a response about each.");
register(["C2-CF-007"], airwayNegatives, "The student elicited negative breathing and swallowing findings and no reported airway red flags.");
register(["C1-IG-007", "C1-CF-007"], positional, "The student elicited worse breathing when lying down.");
register(["C1-IG-008", "C1-CF-006"], drool, "The student elicited drooling or difficulty handling secretions.");
register(["C1-CF-001"], finding(breathing, breathProblem,
  /\b(?:short of breath|trouble breathing|difficulty breathing|breathless|dyspnea)\b/, /\b(?:can you breathe|breathing (?:normally|okay|fine))\b/), "The student elicited a breathing problem.");
register(["C1-CF-003"], finding(/\b(?:swallow\w*|dysphagia|odynophagia)\b/,
  /\b(?:(?:can't|cannot|hard to|painful to|hurts? to|unable to) swallow|(?:trouble|difficulty|painful|pain when) swallowing|swallow\w*.{0,20}(?:hurts?|difficult|hard|painful)|(?:can't|cannot|unable to) get (?:any )?(?:liquids?|water|fluids?) down|dysphagia)\b/,
  /\b(?:trouble|difficult\w*|hurt\w*|pain\w*|hard|dysphagia)\b/, /\b(?:can you swallow|able to swallow|swallowing (?:normally|okay|fine))\b/),
  "The patient confirmed difficulty swallowing in response to a swallowing question.");
register(["C1-CF-005"], finding(/\b(?:voice|muffled|hoarse)\b/, /\b(?:muffled|hoarse|voice (?:has )?(?:changed|sounds different))\b/),
  "The student elicited a change in voice.");

register(["C2-IG-002"], penicillinStatus, "The allergy inquiry established penicillin-class allergy status.");
register(["C2-IG-007"], firstWeek, "The student elicited a week of tooth symptoms.");
register(["C2-IG-008"], turns => first(turns, (q, t) =>
  (chills.test(q) && confirmed(t.answer, chills)) || (weak.test(q) && confirmed(t.answer, weak))),
  "The student asked about and elicited chills, weakness or fatigue.");
register(["C2-CF-002"], finding(/\b(?:fevers?|feverish|high temperature)\b/, /\b(?:fever(?:ish)?|high temperature|(?:feel|felt|feeling) (?:very |really )?hot(?! (?:outside|in|after|when)))\b/, /\b(?:fevers?|feverish|high temperature)\b/),
  "The student elicited fever or feeling feverish.");
register(["C2-CF-003"], finding(/\b(?:swelling|swollen|puff\w*|(?:what\x27s|what is) (?:happening|going on) (?:to|with) (?:your |the )?(?:cheek|face))\b/,
  /\b(?:(?:cheek|face|facial).{0,25}(?:swell\w*|swollen|puff\w*)|(?:swelling|swollen|puff\w*).{0,25}(?:face|cheek))\b/, /\b(?:face|facial|cheek)\b/),
  "The student elicited facial swelling.");
register(["C2-CF-006"], systemic, "The student elicited chills and weakness or fatigue.");
register(["C3-IG-002", "C4-IG-002"], medicationAllergy, "The student asked about penicillin or medication allergies.");
register(["C3-IG-003"], turns => painQuestion(turns, "cold"), "The student asked how cold affects the tooth.");
register(["C3-IG-005"], turns => painQuestion(turns, "bite"), "The student asked about biting, chewing or pressure on the tooth.");
register(["C4-CF-003"], turns => currentPain(turns, false), "The student elicited that the pain is currently constant.");
register(["C4-IG-008"], turns => currentPain(turns, true), "The student elicited both constant current pain and a rating of seven out of ten.");
register(["C3-CF-002"], oralAbscess, "The inquiry and the oral findings established a local abscess.");
register(["C3-IG-007"], intolerance, "The student elicited both ulcer history and intolerance to an NSAID.");
register(["C3-IG-008"], radiation, "The student elicited pain radiating to the right ear.");
register(["C3-IG-009"], turns => negativeScreen(turns, airwayTopics),
  "The patient denied breathing, swallowing, voice and mouth-opening problems when asked.");
register(["C4-IG-007"], returnedPain, "The student elicited the five-day course and the pain stopping and returning.");
register(["C4-IG-009"], hives, "The student elicited hives from penicillin.");
register(["C4-IG-010"], negativeScreen, "The student screened for fever, swelling, drainage, swallowing and breathing problems and elicited negatives.");
register(["C4-PC-005"], access, "The student assessed access to dental follow-up, including affordability.");
register(["C2-IG-006", "C3-IG-006", "C4-IG-006"], homeMedication, "The student asked about medication use before the visit.");

export function historyEvidence(id: string, messages: Message[]) {
  if (id === "C4-IG-011") {
    const evidence = accessAndPreference(turnsOf(messages));
    if (evidence) return { evidence, rationale: "The learner elicited both an access barrier and the preference to preserve the tooth." };
  }
  if (id.startsWith("C5-")) return caseFiveHistory(id, messages);
  const rule = rules.get(id);
  if (rule) return { rationale: rule.rationale, evidence: rule.select(turnsOf(messages)) ?? [] };
}
