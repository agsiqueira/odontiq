import type { InternalFact, PatientDisclosureFact } from "./patientDisclosure";

// These topics can be asked independently in a list. An absent entry in the
// case is not evidence of a negative symptom. Keep uncertainty turn-local.
const unspecified = "unspecified.";
const topics = [
  { intent: "drainage", label: "any drainage", pattern: /\b(?:drainage|draining|pus)\b/i },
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

// A plan can mention the clinic, the fee and two procedures. Resolve a
// preference against the alternatives in the question, never infer consent.
export function asksToothPreference(message: string, previousQuestion: string): boolean {
  const text = message.trim().replace(/[?.!]+$/, "");
  const parts = text.split(/(?<=[.!;])\s+/);
  const request = parts.pop()!;
  // Never discard a separate question about access or a patient's history.
  if (text.includes("?") || parts.some(part => /^(?:can|could|did|do|does|are|what|where|when|how|which|would)\b/i.test(part))) return false;
  if (/\b(?:cost|fees?|afford|pay|insurance|clinic|free|sliding|travel|daughter|child|appointment|pain relief)\b/i.test(request)) return false;
  const referential = /^(?:what|which(?: option| one| treatment)?) (?:would|do) you (?:prefer|choose|like|want)$/i.test(request);
  if (!referential && !/^(?:would|do|which|what)\b.*\b(?:prefer|rather|choose|like|want)\b/i.test(request)) return false;
  const options = referential ? (parts.at(-1) ?? previousQuestion) : request;
  return /\b(?:root canal|sav(?:e|ing)|keep(?:ing)?)\b/i.test(options)
    && /\b(?:extract(?:ion|ing)?|pulled|pull(?:ing)?|remov(?:e|al|ing))\b/i.test(options)
    && !/\b(?:can't|cannot|not|won't|isn't|unavailable|ruled out)\b/i.test(options);
}

function unanswered(intent: string, label: string, order: number): InternalFact {
  return {
    id: unspecified + intent, topic: "medical_history",
    text: "I am not sure about " + label + ".",
    questionIntents: [intent], broadEligible: false, aliases: [], order,
  };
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
  const q = question.trim().replace(/[?.!]+$/, "").replace(/\s+/g, " ");
  const only = (ids: string[]) => {
    const exact = facts.filter(f => ids.includes(f.id));
    return exact.length === ids.length ? exact : undefined;
  };
  // An effect is distinct from use, dosage and tolerance. A recent
  // medication list or an unrelated intervention is not a pain-remedy turn.
  const asksEffect = /^(?:did|has|does|is|was) (?:it|that|the (?:medicine|medication|painkiller)) (?:help(?:ed|ing)?|work(?:ed|ing)?|effective|make a difference|give you (?:any )?relief)(?: (?:at all|much|with (?:the |your )?pain))?$/i;
  if ((caseId === "case-02" || caseId === "case-03") && asksEffect.test(q) && asksPainRemedy(previousQuestion)) {
    return [unanswered("pain_relief", "whether it helped", facts.length)];
  }
  const asksLingering = /^(?:how long (?:does|did) (?:it|that|the pain) (?:last|linger|continue)(?: (?:after(?: that|wards)?|once (?:the )?cold is gone))?|does (?:it|the pain) (?:linger|keep hurting) after that)$/i.test(q);
  if (caseId === "case-05" && asksLingering && /\bcold\b/i.test(previousQuestion) && !/\b(?:hot|heat|bite|biting|sleep|medicine|fever|chills)\b/i.test(previousQuestion)) return only(["c5.lingering"]);
  if (asksPainRemedy(question) && remedyIds[caseId]) return only(remedyIds[caseId]);
  if (/^(?:(?:can|could|would) you |how (?:do|would) you )?describe (?:the |your |this )?(?:tooth ?)?pain(?: (?:to me|for me))?$/i.test(q)) {
    if (caseId === "case-01") return only(["c1.pain"]);
    if (caseId === "case-04") return only(["c4.constant", "c4.biting"]);
  }
  if (caseId === "case-02" && /^(?:(?:what|how) about (?:when you (?:eat|drink) )?(?:something )?cold(?: (?:drinks?|water|food))?|does (?:drinking |eating )?(?:something )?cold(?: (?:drinks?|water|food))? (?:hurt|bother|affect|trigger)(?: (?:it|you|your tooth|the pain))?)$/i.test(q))
    return only(["c2.thermal-history"]);
  if (caseId === "case-04" && /^(?:is it (?:painful|uncomfortable) to|does it hurt (?:when you|to)|does) (?:bite|biting|chew|chewing|tap|tapping)(?: (?:or|and) (?:bite|biting|chew|chewing|tap|tapping))?(?: on)?(?: (?:the tooth|your tooth|it))?(?: hurt)?$/i.test(q))
    return only(["c4.biting"]);
  if (caseId === "case-05" && /^(?:when (?:was your last (?:visit to the dentist|dental visit|dental appointment)|did you last (?:visit|see) (?:a|the|your) dentist)|how long (?:ago was your last dental visit|since you last saw (?:a|the|your) dentist))$/i.test(q))
    return only(["c5.dental-history"]);
  if (caseId === "case-05" && /^(?:what number would you give (?:it|the pain)|how bad is (?:it|the pain)) (?:from |on a scale of )?(?:zero|0|one|1) (?:to|-) (?:10|ten)$/i.test(q)) return only(["c5.severity"]);
  if (caseId === "case-02" && /^(?:when did (?:that|it) (?:start|begin)|how long has (?:it|that) been going on)$/i.test(q)
    && /\b(?:swelling|swollen|puffy)\b/i.test(previousQuestion)
    && !/\b(?:pain|fever|toothache)\b/i.test(previousQuestion)) return only(["c2.swelling"]);
  if (caseId === "case-04" && /^(?:did it (?:use|used) to|what about (?:earlier|before))$/i.test(q)
    && /\bcold\b/i.test(previousQuestion) && !/\b(?:hot|heat|bite|biting)\b/i.test(previousQuestion)) return only(["c4.cold-prior"]);
  return undefined;
}

const uncertainty = /\b(?:not (?:really |quite )?sure|unsure|uncertain|(?:don't|do not) (?:know|remember|recall)|(?:can't|cannot) (?:say|remember|recall|tell))\b/i;

export function unknownAnswer(id: string) {
  if (id === "unspecified.pain_relief") return "I'm not sure whether it helped.";
  const topic = topics.find(t => id === unspecified + t.intent);
  if (topic) return "I'm not sure about " + topic.label + ".";
}

export function acknowledgesUnknown(response: string, id: string): boolean | undefined {
  if (id === "unspecified.pain_relief") {
    return /^I(?:'m| am) not sure (?:if|whether) it helped[.!]?$/i.test(response.trim());
  }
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
  if (facts.some(f => f.id === "c1.swelling-location")) {
    if (/\b(?:swelling|swollen)\b/i.test(question)) {
      if (/\b(?:where|which side|both sides|location)\b/i.test(question)) add("swelling_location");
      if (/\b(?:spread\w*|progress\w*|worse\w*|how fast|how quickly)\b/i.test(question)) add("swelling_progression");
    }
    if (/\btongue\b/i.test(question) && /\b(?:position|pushed|higher|up(?:ward)?|elevated)\b/i.test(question)) add("tongue_position");
    if (/\b(?:noisy breathing|stridor|noise when you breathe|breathing (?:sound|noise))\b/i.test(question)) {
      add("noisy_breathing");
      if (/\b(?:short(?:ness)? of breath|trouble breathing|difficulty breathing|hard to breathe)\b/i.test(question)
        && !/\b(?:flat|sitting|upright|lying)\b/i.test(question)) add("breathing");
    }
  }
  for (const topic of topics) {
    if (!topic.pattern.test(question) || (timingOnly && topic.intent === "chills")) continue;
    if (topic.intent === "drainage") {
      // Case 3 describes swelling but does not say whether it drained.
      // A proposed incision and drainage is a procedure, not a symptom.
      if (facts.some(f => f.id === "c3.oral-swelling") && /\b(?:any|notice\w*|seen|have you had|is there|has there been|do you have)\b/i.test(question)
        && !/\b(?:incision|procedure|consent|perform|offer|recommend|plan|propose)\b/i.test(question)) {
        explicit.push(unanswered(topic.intent, topic.label, facts.length));
      }
      continue;
    }
    if (add(topic.intent)) continue;
    // Some cases record a joint negative for fever and chills.
    const source = facts.find(f => topic.pattern.test(f.text) && !f.id.endsWith(".systemic-timeline"));
    if (source) explicit.push(source);
    else explicit.push(unanswered(topic.intent, topic.label, facts.length));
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
  if (!hasUnknown && explicit.length === 1 && selected.length && !/(?:\.no-fever|c1\.(?:noisy-breathing|tongue|swelling-progression)|c5\.(?:severity|spontaneous))$/.test(explicit[0].id)) return selected;
  return [...keep, ...explicit];
}

export function isUnspecifiedFact(fact: PatientDisclosureFact) {
  return fact.id.startsWith(unspecified);
}
