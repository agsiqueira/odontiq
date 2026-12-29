import type { InternalFact, PatientDisclosureFact } from "./patientDisclosure";

// These topics can be asked independently in a list. An absent entry in the
// case is not evidence of a negative symptom. Keep uncertainty turn-local.
const topics = [
  { intent: "body_aches", label: "body aches", pattern: /\b(?:(?:body|muscle|generalized|all[- ]over) (?:aches?|pains?|soreness)|(?:achy|aching|sore|aches?) all over|(?:whole )?body (?:aches?|hurts?)|myalgias?)\b/i },
  { intent: "nausea", label: "nausea", pattern: /\b(?:nausea|nauseous|nauseated|queasy|sick to (?:my|your) stomach)\b/i },
  { intent: "vomiting", label: "vomiting", pattern: /\b(?:vomit(?:ed|ing)?|thr(?:ow|ew|own|owing) up)\b/i },
  { intent: "dizziness", label: "dizziness", pattern: /\b(?:dizzy|dizziness|light[- ]?headed(?:ness)?)\b/i },
  { intent: "cough", label: "a cough", pattern: /\bcough(?:s|ed|ing)?\b/i },
  { intent: "headache", label: "headaches", pattern: /\bheadaches?\b/i },
  { intent: "sore_throat", label: "a sore throat", pattern: /\b(?:sore throat|throat (?:pain|soreness|hurts?))\b/i },
  { intent: "chills", label: "chills", pattern: /\b(?:chills?|shiver(?:ing|s|ed)?)\b/i },
  { intent: "surgical_history", label: "my surgical history", pattern: /\b(?:surgical history|surgeries|operations?|(?:had|previous|prior|past|any|undergone) (?:any |a )?surgery)\b/i },
] as const;

// A request about remedies for this pain differs from an inventory of all
// prescriptions, contraindications, antibiotics and past medication history.
function asksPainRemedy(question: string) {
  return /^(?:(?:have you|did you|are you) (?:already )?(?:take|taken|tried|try|taking|used|use) (?:anything|any (?:pain )?(?:meds|medicine|medication))|what (?:have you (?:taken|tried|used)|did you (?:take|try|use)|are you taking)) (?:so far )?(?:for|to help with|to relieve) (?:the |your |this )?(?:tooth |dental )?(?:pain|toothache)(?: (?:yet|so far|at home))?[?.!]*$/i.test(question.trim());
}

export function focusedRequestFacts(
  question: string, previousQuestion: string, caseId: string, facts: InternalFact[],
): InternalFact[] | undefined {
  const remedyIds: Record<string, string[]> = {
    "case-01": ["c1.otc-unknown"],
    "case-02": ["c2.med"],
    "case-03": ["c3.ibuprofen", "c3.prior-acetaminophen-unknown"],
    "case-04": ["c4.medication"],
    "case-05": ["c5.med"],
  };
  const q = question.trim().replace(/[?.!]+$/, "");
  const only = (ids: string[]) => {
    const exact = facts.filter(f => ids.includes(f.id));
    return exact.length === ids.length ? exact : undefined;
  };
  if (asksPainRemedy(question) && remedyIds[caseId]) return only(remedyIds[caseId]);
  if (caseId === "case-05" && /^(?:what number would you give (?:it|the pain)|how bad is (?:it|the pain)) (?:from |on a scale of )?(?:zero|0|one|1) (?:to|-) (?:10|ten)$/i.test(q)) return only(["c5.severity"]);
  if (caseId === "case-02" && /^(?:when did (?:that|it) (?:start|begin)|how long has (?:it|that) been going on)$/i.test(q)
    && /\b(?:swelling|swollen|puffy)\b/i.test(previousQuestion)
    && !/\b(?:pain|fever|toothache)\b/i.test(previousQuestion)) return only(["c2.swelling"]);
  if (caseId === "case-04" && /^(?:did it (?:use|used) to|what about (?:earlier|before))$/i.test(q)
    && /\bcold\b/i.test(previousQuestion) && !/\b(?:hot|heat|bite|biting)\b/i.test(previousQuestion)) return only(["c4.cold-prior"]);
  return undefined;
}

const unspecified = "unspecified.";
const uncertainty = /\b(?:not (?:really |quite )?sure|unsure|uncertain|(?:don't|do not) (?:know|remember|recall)|(?:can't|cannot) (?:say|remember|recall|tell))\b/i;

export function unknownAnswer(id: string) {
  const topic = topics.find(t => id === unspecified + t.intent);
  if (topic) return "I'm not sure about " + topic.label + ".";
}

export function acknowledgesUnknown(response: string, id: string): boolean | undefined {
  const topic = topics.find(t => id === unspecified + t.intent ||
    (t.intent === "surgical_history" && id.endsWith(".surgery-unknown")));
  if (!topic) return;
  const mentions = response.replace(/[’‘]/g, "'")
    .split(/[.!?;]|\b(?:but|however|and I|and my)\b/i)
    .filter(clause => topic.pattern.test(clause) || topic.intent === "surgical_history" && /\bsurgery\b/i.test(clause));
  return mentions.length > 0 && mentions.every(clause => uncertainty.test(clause)
    && !/\b(?:no|never|definitely|certainly|i(?:'ve| have| had| don't have| haven't had))\b/i.test(clause.split(uncertainty)[0])
    && !/\b(?:i've had|i had|i have|i feel|no|never)\b[^.!?;]{0,30}$/i.test(clause.split(topic.pattern)[0].split(uncertainty)[0]));
}

// Merge explicitly asked concepts with the existing case-specific selector.
// A single-intent match (e.g. allergy) must not consume the rest of a list.
export function completeClinicalRequests(
  question: string, facts: InternalFact[], selected: InternalFact[],
): InternalFact[] {
  if (/\b(?:your (?:daughter|son|child)|does (?:she|he)|what if|if you (?:have|develop|notice))\b/i.test(question)) return selected;
  const timingOnly = /\b(?:when|how long|start(?:ed)?|beg[ai]n)\b/i.test(question)
    && selected.some(f => /\.(?:systemic-timeline|airway-duration)$/.test(f.id));
  const explicit: InternalFact[] = [];
  const add = (intent: string) => {
    const matching = facts.filter(f => f.questionIntents.includes(intent));
    explicit.push(...matching);
    return matching.length > 0;
  };
  if (/\b(?:zero|0|one|1)\s*(?:to|-)\s*(?:10|ten)\b/i.test(question)
    && /\b(?:how bad|severity|pain|rate your pain)\b/i.test(question)) {
    const severity = facts.find(f => f.id === "c5.severity");
    if (severity) explicit.push(severity);
  }
  if (/\b(?:comes? on by itself|without (?:a )?trigger)\b/i.test(question)) add("spontaneous_pain");
  for (const topic of topics) {
    if (!topic.pattern.test(question) || (timingOnly && topic.intent === "chills")) continue;
    if (add(topic.intent)) continue;
    // Some cases record a joint negative for fever and chills.
    const source = facts.find(f => topic.pattern.test(f.text) && !f.id.endsWith(".systemic-timeline"));
    if (source) explicit.push(source);
    else explicit.push({
      id: unspecified + topic.intent, topic: "medical_history",
      text: "I am not sure about " + topic.label + ".",
      questionIntents: [topic.intent], broadEligible: false, aliases: [], order: facts.length,
    });
  }
  if (!timingOnly && /\b(?:fevers?|feverish)\b/i.test(question)
    && !selected.some(f => /(?:home-temperature|temperature-unknown)$/.test(f.id))) add("fever");
  if (/\b(?:voice|muffled|hoarse(?:ness)?)\b/i.test(question)) add("voice_change");
  if (!timingOnly && /\b(?:swallow(?:ing)?|swallwing|dysphagia)\b/i.test(question)) {
    const liquids = /\b(?:liquids?|water|drinks?|sips?)\b/i.test(question);
    if (!add(liquids ? "swallowing_liquids" : "swallowing")) add(liquids ? "swallowing" : "swallowing_liquids");
  }
  if (!timingOnly && /\b(?:breath(?:e|ing)?|dyspnea)\b/i.test(question)
    && !/\b(?:noisy|noise|sitting|upright|lying|lie|flat|recline|bad breath)\b/i.test(question)) add("breathing");
  if (/\b(?:chew(?:ing)?|(?:difficulty|trouble|hard|painful) (?:to |with )?eat(?:ing)?)\b/i.test(question)
    && !/\b(?:broke|cracked|filling|hard object)\b/i.test(question)) {
    const chewing = facts.find(f => f.id.endsWith(".chewing"));
    if (chewing) explicit.push(chewing);
    else add("biting");
  }
  if (/\b(?:medical|health) (?:history|conditions?|problems?|issues?)\b/i.test(question)) add("medical_conditions");
  if (/\ballerg(?:y|ies|ic)\b/i.test(question)) add("allergies");
  if (!/\b(?:otc|over.the.counter|(?:pain|nonprescription) medicine)\b/i.test(question)
    && /\b(?:medications?|medicines?|meds)\b(?! (?:allerg|reaction))/i.test(question.replace(/\ballerg\w* (?:to )?(?:any )?(?:medications?|medicines?|meds)\b/gi, ""))) add("medications");
  if (!explicit.length) return selected;

  // Topic-based broad selection can supply unrelated facts for unknown symptoms.
  // Use only facts with an intent match in that situation.
  const hasUnknown = explicit.some(f => f.id.startsWith(unspecified));
  const keep = selected.filter(f => !hasUnknown || explicit.includes(f) ||
    f.questionIntents.some(intent => intent !== "pain" && intent !== "current_pain"));
  if (explicit.length === 1 && explicit[0].id.endsWith(".nkda")
    && /\b(?:medication allergies|allerg\w* to (?:any )?medications?)\b/i.test(question)) return explicit;
  if (!hasUnknown && explicit.length === 1 && selected.length && !/(?:\.no-fever|c5\.(?:severity|spontaneous))$/.test(explicit[0].id)) return selected;
  return [...keep, ...explicit];
}

export function isUnspecifiedFact(fact: PatientDisclosureFact) {
  return fact.id.startsWith(unspecified);
}
