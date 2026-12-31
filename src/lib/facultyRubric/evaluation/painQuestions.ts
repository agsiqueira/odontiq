import { cite, uncertain, type Turn } from "./historyTurns";

// Case 3 grades the student's question, regardless of the patient's answer.
// Do not attach the reply, use a volunteered symptom or confuse advice with history.
const discomfort = /\b(?:pain\w*|hurts?|aches?|sore|sensitivity|sensitive|discomfort|tender\w*|bothers?|worse|worsen\w*|sharp|throb\w*|trigger\w*|aggravat\w*)\b/;
const bite = /\b(?:bit(?:e|ing)|chew(?:ing)?|tap(?:ping)?|percussion|teeth (?:come|coming|touch|meet)|(?:touch\w*|press\w*|contact) (?:on |against )?(?:your |the |that |this )?(?:tooth|teeth)|(?:tooth|teeth) (?:(?:is|are|was|were) (?:being )?(?:touched|pressed|tapped)|touch\w*|contact|pressure))\b/;
const cold = /\b(?:cold|ice(?:d)?|icy|chilled|cool (?:drinks?|water|foods?)|temperature sensitivity)\b/;
const unrelatedCold = /\b(?:colds|cold sores?|cough|flu|fever|chills?|body temperature|common cold|ice pack|compress|medicine|medication|how often|your (?:tongue|cheek|lip|jaw)|gum habit)\b/;
const advice = /\b(?:avoid|stop (?:eating|chewing|biting)|prescribe|recommend|will help|helps?|relieve|treat|should|would you like|do you want|did i|can i|may i|going to|let me|try to|if it gets)\b/;
const effect = /\b(?:what happens|bring (?:it|the pain) on|what do you (?:feel|notice)|how (?:is it|does it feel)|how does .{0,32} affect|what about|how about|any (?:trouble|difficulty)|can you (?:bite|chew))\b/;

export function painQuestion(turns: Turn[], kind: "cold" | "bite") {
  for (const t of turns) {
    for (const q of t.questions) {
      if (advice.test(q)) continue;
      if (kind === "cold") {
        if (!cold.test(q) || unrelatedCold.test(q) ||
            /\b(?:have|had|catch|caught|getting|a|your) (?:a )?cold\b(?! (?:drink|food|water|liquid|air|thing))|\b(?:cold (?:medicine|symptoms?|sore|weather outside)|feel cold|cold sweats?)\b/.test(q)) continue;
      } else if (!bite.test(q) || /\b(?:bite (?:your |the )?(?:lip|tongue|cheek)|bite (?:alignment|guard)|chew (?:gum|tobacco)|tap water|insect bite|dog bite)\b/.test(q)) continue;
      if (discomfort.test(q) || effect.test(q) || /\b(?:react|sensation|feel when|sensitive to|response to)\b/.test(q)) return [t.question];
    }
  }
}

// Case 4 grades elicitation, so a finding must be in the immediate answer.
// The two parts may be established in separate exchanges, in either order.
const course = /\b(?:constant\w*|continuous\w*|always|all (?:day|the time)|non[- ]?stop|persistent|intermittent|come(?:s)? and go(?:es)?|ever (?:ease|stop|let up|go away)|pain[- ]free|breaks?|there (?:even )?at rest|describe (?:the |your |this )?pain|what(?:'s| is) (?:the |your )?pain like)\b/;
const sustained = /\b(?:constant(?:ly)?|continuous(?:ly)?|always (?:there|hurts?|in pain|aching)|all (?:the time|day long)|non[- ]?stop|persistent|never (?:stops?|goes away|lets up)|(?:doesn't|does not) (?:stop|go away|let up)|without (?:a )?break)\b/;
const severity = /\b(?:how (?:bad|much (?:does|pain|is it|do you hurt)|severe|strong|intense)|severity|intensity|rate (?:it|that|the|your|this|pain)|pain (?:score|scale|level)|out of (?:ten|10)|(?:0|zero|1|one)\s*(?:to|-|through)\s*(?:ten|10))\b/;
const seven = /\b(?:7|seven)\s*(?:\/|out of)\s*(?:10|ten)\b/;
const unrelated = /\b(?:swelling|bleeding|drainage|fever|headache|medication|sliding scale|blood pressure|pulse rate|how much (?:money|does it cost)|how bad (?:was|did)|used to|last week|yesterday|previously|previous pain|when it started)\b/;
const negative = /\b(?:not|isn't|wasn't|no longer|used to|only when|only if|intermittent|comes and goes|sometimes|on and off|i wish|was (?:a )?(?:seven|7|constant))\b/;

export function currentPain(turns: Turn[], includeRating: boolean) {
  let duration: Turn | undefined;
  let rating: Turn | undefined;
  for (const t of turns) {
    if (!t.reply) continue;
    const qs = t.questions.filter(q => !advice.test(q) && !unrelated.test(q));
    const askCourse = qs.find(q => course.test(q));
    const askRating = qs.find(q => severity.test(q));
    if (!askCourse && !askRating) continue;
    const a = t.answer;
    if (uncertain.test(a) || a.includes("?") || unrelated.test(a)) continue;
    const single = t.questions.length === 1 && !/\b(?:or|and|not|no|isn't|doesn't)\b|,/.test(t.questions[0]);
    if (askCourse) {
      const yes = single && /^(?:is|does|has)\b/.test(askCourse) && sustained.test(askCourse) &&
        /^(?:yes|yeah|yep|it is|it does|yes it is)[.!]?$/.test(a);
      if (negative.test(a) || /^(?:no|nope)\b/.test(a)) duration = undefined;
      else if (yes || sustained.test(a)) duration = t;
    }
    if (askRating) {
      const onTen = /\b(?:10|ten)\b/.test(askRating);
      const bare = onTen && /^(?:(?:it(?:'s| is)|about|a|around) )*(?:seven|7)[.!]?$/.test(
        askCourse && sustained.test(a) ? a.split(/(?<=[.!?])\s+/).at(-1)! : a);
      if (/\b(?:\d+|one|two|three|four|five|six|eight|nine|ten)\s*(?:\/|out of)\s*(?:10|ten)\b/.test(a.replace(seven, "")) ||
          negative.test(a) || /\b(?:was|before|yesterday)\b/.test(a)) rating = undefined;
      else if (seven.test(a) || bare) rating = t;
    }
  }
  if (duration && (!includeRating || rating)) {
    return cite(...turns.filter(t => t === duration || (includeRating && t === rating)));
  }
}
