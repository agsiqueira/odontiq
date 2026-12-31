import type { FacultyEvaluationMessage } from "./types";

const throbbing = /\b(?:throb(?:s|bing)?|puls(?:es|ing|ating|ates?)|pound(?:ing|s)?|beats? (?:like|with)|(?:like|feel) (?:a |my )?heart ?beat)\b/i;
const quality = /\bwhat(?:'s| is) (?:the |your |this )?(?:pain|toothache|discomfort|it) like\b|\b(?:describe|characteri[sz]e|character|quality|kind|type|sort)\b.{0,45}\b(?:pain|(?:tooth)?ache|discomfort|sensation)\b|\b(?:what|how|describe)\b.{0,35}\b(?:it|this|pain|tooth|ache|toothache)\b.{0,12}\bfeels?\b|\b(?:sharp|dull|stabbing|aching|burning)\b/i;
const sleepTopic = /\b(?:sleep\w*|asleep|awake\w*|wak(?:e|es|ing)|woke|woken|ke(?:ep\w*|pt) you up|at night|during the night|nighttime|overnight|nocturnal)\b/i;
const wakes = /\b(?:wak(?:e|es|ing)|woke|woken) (?:me |myself )?(?:up|(?:at|every|each) night|from (?:my )?sleep)\b|\b(?:keep\w*|kept) me (?:up|awake|from sleeping)\b|\bup all night\b/i;
const brokenSleep = /\b(?:interrupt\w*|disturb\w*|disrupt\w*|affect\w*|ruin\w*|losing|lost|broken|poor|missed|little) (?:my )?sleep\b|\bsleep (?:is|was|has been) (?:interrupted|disturbed|disrupted|affected)\b/i;
const difficultySleeping = /\b(?:can't|cannot|couldn't|barely|hardly|unable to|difficult to|hard to|trouble|difficulty|problem(?:s)?|struggl\w* to|haven't been able to) (?:get (?:any |back to )?|fall |stay |falling |staying )?(?:asleep|sleeping|sleep)\b/i;
const inquiry = /^(?:(?:so|and|please|also)[, ]+)*(?:what|when|how|which|could|would|can|is|are|has|have|did|do|does|any|describe|tell me)\b/i;
const uncertain = /\b(?:maybe|unsure|not (?:sure|certain)|don't (?:know|remember)|can't (?:tell|remember)|might|possibly|i guess)\b/i;
const denied = /\b(?:no|not|never|without|isn't|doesn't|hasn't|wasn't|didn't|don't|wouldn't|hardly ever|no longer)\b/i;
const unrelated = /\b(?:headache|chest|heart rate|blood pressure|sleep apnea|sleeping pills?|sleep medication|when you wake up|morning routine|alarm|(?:my|your) (?:baby|child|kids|dog|cat|partner|husband|wife|son|daughter)|work shift|what time|go to bed)\b/i;

function normalize(text: string) {
  return text.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
}

const sentences = (text: string) => text.split(/(?<=[.?!;])\s+/);

function asksAbout(s: string, sleep: boolean) {
  if ((!inquiry.test(s) && !s.endsWith("?")) || unrelated.test(s) ||
      /\b(?:if|unless|would you like|can you take|should you|call|return|come back|recommend|treat|medicine|medication|help you sleep|mean to you|are you familiar with)\b/i.test(s)) return false;
  if (sleep) return sleepTopic.test(s);
  // Asking for a number, duration or location alone does not elicit character.
  return throbbing.test(s) || quality.test(s) && !/\b(?:where|how long|how bad|how severe|rate|location|when did|feel about|feel better)\b/i.test(s);
}

function confirms(question: string, answer: string, sleep: boolean) {
  const questions = sentences(question);
  if (!questions.some(s => asksAbout(s, sleep))) return false;
  const replies = sentences(answer);
  if (uncertain.test(answer) || unrelated.test(answer) || /\b(?:used to|no longer|not anymore)\b/i.test(answer)) return false;

  // A bare affirmative can resolve one positive yes/no question. Never
  // infer which option or sub-question the patient was agreeing with.
  if (/^(?:yes|yeah|yep|it does|it is|absolutely)(?:,? it (?:does|is))?[.!]?$/i.test(answer)) {
    return questions.length === 1 && /^(?:is|does|has|did|do|are|have)\b/i.test(question) &&
      !denied.test(question) && !/\b(?:and|or)\b/i.test(question) &&
      (sleep
        ? /\b(?:wake (?:you|up)|wak(?:es|ing) you|woken you|ke(?:ep\w*|pt) you (?:awake|up|from sleeping)|interrupt\w*|disrupt\w*|disturb\w*|interfere\w*|trouble sleeping|difficulty sleeping)\b/i.test(question)
        : throbbing.test(question));
  }

  const finding = sleep
    ? (s: string) => wakes.test(s) || brokenSleep.test(s) || difficultySleeping.test(s)
    : (s: string) => throbbing.test(s);
  const clauses = replies.flatMap(s => s.split(/,\s+|\s+(?:but|however|instead)\s+/i));
  if (clauses.some(s => finding(s) && denied.test(s))) return false;
  if (sleep && /\b(?:sleep(?:ing)? (?:fine|well|normally)|when i wake up|after i wake up|on waking)\b/i.test(answer)) return false;
  return clauses.some(s => !s.includes("?") && finding(s) && !denied.test(s));
}

function isPainHistoryFinding(name: string) {
  return name === "elicited-throbbing-pain" || name === "elicited-nocturnal-sleep-disruption";
}

type Exchange = { question: FacultyEvaluationMessage; reply: FacultyEvaluationMessage };

function* exchanges(messages: FacultyEvaluationMessage[]) {
  for (let i = 0; i + 1 < messages.length; i++) {
    const question = messages[i];
    const reply = messages[i + 1];
    if (question.role === "student" && reply.role === "patient") {
      yield { question, reply };
    }
  }
}

function supports(pair: Exchange, sleep: boolean) {
  return confirms(normalize(pair.question.content), normalize(pair.reply.content), sleep);
}

// Return a single, reproducible pair, never a union of the transcript.
// Student content, the patient script, and checklist flags alone are insufficient.
export function painHistoryExchange(name: string, messages: FacultyEvaluationMessage[]) {
  if (!isPainHistoryFinding(name)) return;
  for (const pair of exchanges(messages)) {
    if (supports(pair, name === "elicited-nocturnal-sleep-disruption")) return pair;
  }
}

const intensity = /\b(?:how (?:bad|intense|strong|severe|much)|scale|rate|severity|intensity|out of (?:ten|10)|(?:to|through) (?:ten|10))\b/i;
const nine = /\b(?:nine|9)\s*(?:\/|out of)\s*(?:ten|10)\b|^(?:a |about (?:a )?)?(?:9|nine)[.!]?$/i;
const spontaneous = /\b(?:spontaneous(?:ly)?|unprovoked|on (?:its|their) own|by itself|without (?:you )?(?:doing anything|touching|eating|biting|chewing)(?: to (?:it|the tooth))?|(?:without|no) (?:any |a )?(?:trigger|stimulus|reason|provocation)|out of (?:the )?nowhere)\b/i;

function elicited(pairs: Exchange[], topic: RegExp, answer: RegExp) {
  return pairs.some(pair =>
    sentences(normalize(pair.question.content)).some(s =>
      (inquiry.test(s) || s.endsWith("?")) && topic.test(s)) &&
    sentences(normalize(pair.reply.content)).some(s =>
      // "Without a trigger" affirms spontaneous pain. Check for negation
      // outside the matched concept, e.g. "it never starts by itself".
      answer.test(s) && !uncertain.test(s) && !denied.test(s.replace(answer, "")) && !s.endsWith("?")));
}

// A model can propose the combined items, but must cite each component.
// Never infer a severity, trigger or patient response from the case definition.
export function supportsPainHistory(
  name: string,
  messages: FacultyEvaluationMessage[],
  learners: FacultyEvaluationMessage[],
  patientIds: string[],
): boolean | undefined {
  if (!isPainHistoryFinding(name) && name !== "elicited-constant-deep-throbbing-nine-of-ten" &&
      name !== "elicited-spontaneous-nocturnal-pain" && name !== "elicited-spontaneous-unprovoked-pain") {
    return undefined;
  }
  const cited = new Set(learners.map(m => m.id));
  const replies = new Set(patientIds);
  const pairs = [...exchanges(messages)].filter(pair =>
    cited.has(pair.question.id) && replies.has(pair.reply.id));
  switch (name) {
    case "elicited-throbbing-pain":
      return pairs.some(pair => supports(pair, false));
    case "elicited-nocturnal-sleep-disruption":
      return pairs.some(pair => supports(pair, true));
    case "elicited-constant-deep-throbbing-nine-of-ten":
      return pairs.some(pair => supports(pair, false)) &&
        elicited(pairs, intensity, nine) &&
        elicited(pairs, quality, /\bdeep\b/i) &&
        elicited(pairs, /\b(?:describe|feel|character|constant|continuous|come and go|stop|always|type|kind)\b/i,
          /\b(?:constant\w*|continuous\w*|nonstop|always|all the time)\b/i);
    case "elicited-spontaneous-nocturnal-pain":
      return pairs.some(pair => supports(pair, true)) && elicited(pairs, spontaneous, spontaneous);
    case "elicited-spontaneous-unprovoked-pain":
      return pairs.some(spontaneousOrNightPain);
  }
}

// Night pain is an accepted alternative in this item. Sleep difficulty
// alone (for example, being unable to nap) does not establish night pain.
export function spontaneousOrNightPain(pair: Exchange) {
  const q = normalize(pair.question.content);
  const a = normalize(pair.reply.content);
  if (unrelated.test(q) || unrelated.test(a) || uncertain.test(a) ||
      /\b(?:if|recommend|should you|come back|call us|would you like)\b/i.test(q)) return false;
  if (elicited([pair], spontaneous, spontaneous)) return true;
  if (spontaneous.test(q) && !denied.test(q) && !/\b(?:and|or)\b/i.test(q) &&
      /^(?:does|did|is|has)\b/i.test(q) && /^(?:yes|it does|yeah)[.!]?$/i.test(a)) return true;
  const night = /\b(?:at night|in the night|last night|overnight|every night|all night|during the night|nighttime|nocturnal|middle of the night)\b/i;
  return (supports(pair, true) && (night.test(q) || night.test(a))) ||
    elicited([pair], sleepTopic, /\b(?:pain|hurts?|aches?)\b.{0,25}\b(?:at night|overnight|during the night)\b|\b(?:night|nighttime|nocturnal) pain\b/i);
}
