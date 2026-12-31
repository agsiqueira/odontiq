import { supportsPainHistory } from "./painHistory";
import type { FacultyEvaluationMessage } from "./types";

const inquiry = /^(?:do(?:es)?|can|is|are|did|what|how|any|have|would|has|could|which|tell me|where|when (?:did|do|was|were))\b/i;
const ask = (s: string) => inquiry.test(s) || s.endsWith("?");
const sentences = (s: string) =>
  s.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim().split(/(?<=[.!?;])\s+/);
const unknown = /\b(?:unsure|not sure|don't know|don't remember|can't remember|no idea)\b/i;
const drug = /\b(?:medications?|meds?|drugs?|medicines?|prescriptions?|penicillin|amoxicillin|antibiotics?|aspirin|ibuprofen|sulfa)\b/i;
const allergy = /\b(?:allerg(?:ies|ic|y)|reactions?|hives|rash|anaphylaxis)\b/i;

// The patient can establish the drug context of a broad allergy question.
// A later medication list or an unrelated reply cannot establish it.
export function medicationAllergyExchange(
  messages: FacultyEvaluationMessage[],
  learnerIds?: Set<string>,
  patientIds?: Set<string>,
) {
  const index = messages.findIndex((question, i) => {
    const reply = messages[i + 1];
    if (question.role !== "student" || reply?.role !== "patient" ||
        (learnerIds && !learnerIds.has(question.id)) ||
        (patientIds && !patientIds.has(reply.id))) return false;
    const answer = sentences(reply.content).join(" ");
    if (unknown.test(answer)) return false;
    return sentences(question.content).some(q => {
      if (!ask(q) || !allergy.test(q) ||
          /\b(?:if|food|foods|seasonal|environmental|pollen|pets?|latex|for (?:your )?allergies|allergy (?:medication|medicine))\b/i.test(q)) return false;
      if (!/\ballerg(?:y|ies|ic)\b/i.test(q) && !drug.test(q)) return false;
      // "I take medication for allergies" is not a drug allergy.
      const mentionsDrugAllergy = sentences(answer).some(a =>
        drug.test(a) && allergy.test(a) &&
        !/\b(?:pollen|seasonal|food|latex|for (?:my |the )?allergies|allergy (?:medication|medicine))\b/i.test(a));
      return mentionsDrugAllergy ||
        (drug.test(q) && /^(?:no|none|nope|yes|i don't|i have none)[.!]?$/i.test(answer));
    });
  });
  return index < 0 ? undefined : messages.slice(index, index + 2);
}

const block = /\b(?:(?:inferior alveolar(?: nerve)?|mandibular|nerve|dental|local) block|local an[ae]?esthe(?:sia|tic)|ianb|numb(?:ing)? (?:the |your |this |that )?(?:tooth|area|jaw|mouth)|(?:numbing|an[ae]?esthetic) (?:shot|injection)|injection (?:to numb|for (?:the )?pain)|lidocaine|bupivacaine)\b/i;
const offer = /\b(?:i|we) (?:can|will|could|offer|recommend|suggest|should|would use|plan to|would like to)\b|\b(?:i'll|we'll|i'd like to|let's|would you like|can i|may i|shall we|i'm offering|my plan is)\b/i;
const refusal = /\b(?:not|no|never|\w+n't|decline|avoid|against|instead of|already|last time|previously|you said|was told|if|unless)\b/i;
const antibiotic = /\b(?:antibiotics?|antimicrobials?)\b/i;
const noIndication = /\b(?:not|never|no|\w+n't|cannot|unnecessary|without|ineffective|avoid|against)\b/i;
const noAntibioticBenefit = /\bantibiotics? (?:alone )?(?:are |would be |is )?(?:not |aren't |isn't |won't |wouldn't |can't |cannot |don't |do not |will not |would not |couldn't )(?:be )?(?:need\w*|require\w*|help|treat|fix|resolve|cure|work|warranted|recommended|appropriate|indicated|necessary|effective|beneficial|useful)\b/i;
const againstAntibiotics = /\b(?:antibiotics? (?:are |is )?(?:unnecessary|ineffective)|(?:don't|doesn't|do not|wouldn't|shouldn't|won't|not|never) (?:need|recommend|prescribe|give|use|require|benefit from) (?:any )?antibiotics?|no (?:need for |indication for )?antibiotics?)\b/i;
const indication = /\b(?:need|require|start|use|recommend|prescribe|give|consider) (?:an? |some |oral |iv )?antibiotics?\b|\bantibiotics? (?:may |can |would |will |could |might )?(?:be |become |are )?(?:needed|indicated|appropriate|recommended|required|necessary|helpful|warranted)\b/i;
const infectionSign = /\b(?:swelling|fever|febrile|systemic (?:signs|symptoms|illness|infection)|spread(?:ing|s)?|cellulitis|pus|drainage)\b/i;
const conditional = /\b(?:if|when|unless|should you develop|only (?:for|with)|in (?:the )?(?:case|presence) of)\b/i;

function explainsAntibiotics(statements: string[], whenNeeded: boolean) {
  return statements.some(s => {
    if (!antibiotic.test(s) ||
        /\b(?:previously|last time|you said|was told|already took)\b/i.test(s)) return false;
    if (whenNeeded) {
      if (!conditional.test(s) || !infectionSign.test(s) || !indication.test(s)) return false;
      return !noIndication.test(s) || /\b(?:unless|not needed (?:now|today),? but)\b/i.test(s);
    }
    // A diagnosis without advice, or advice without an explanation, is insufficient.
    if (conditional.test(s) || !(noAntibioticBenefit.test(s) || againstAntibiotics.test(s))) return false;
    const reason = /\b(?:(?:because|since|as there)\b.{1,80}\b(?:infection|tooth|viral|inflammation|pulpitis|swelling|fever|abscess|bacterial|bacteria)|won't (?:fix|treat|resolve|cure)|can't (?:fix|treat|resolve|cure)|do(?:es)? not (?:treat|resolve|fix|cure))\b/i;
    const noInfection = /\b(?:no|without|don't (?:see|have)|isn't|not)\b.{0,65}\b(?:infection|abscess|swelling|fever|spreading)\b/i;
    return reason.test(s) || statements.some(other => noInfection.test(other));
  });
}

// Composite findings need evidence of each requested topic in a learner-led
// exchange. A discussion of costs alone cannot establish a treatment preference.
function elicitedAllTopics(
  messages: FacultyEvaluationMessage[],
  learners: Set<string>,
  patients: Set<string>,
  includeSmoking: boolean,
) {
  const exchanges = messages.flatMap((m, i) => {
    const p = messages[i + 1];
    if (m.role !== "student" || !learners.has(m.id) || p?.role !== "patient" ||
        !patients.has(p.id) || !sentences(m.content).some(ask)) return [];
    return [{ question: m.content, answer: p.content }];
  });
  const has = (q: RegExp, a: RegExp, excludes?: RegExp) =>
    exchanges.some(({ question, answer }) =>
      q.test(question) && a.test(answer) && !excludes?.test(answer));
  return has(/\b(?:afford|pay|insurance|cost|access|clinic|dentist|dental care)\b/i,
             /\b(?:afford|pay|insurance|cost|clinic|sliding.scale|wait|appointment)\b/i) &&
    has(/\b(?:save|keep|extract(?:ion)?|remove|root canal|prefer|goal)\b/i,
        /\b(?:(?:save|keep|preserve) (?:the |this |my )?(?:tooth|it)|root canal|avoid (?:an )?extraction)\b/i,
        /\b(?:not|never|don['’]t|rather not|no desire to)\b.{0,30}\b(?:save|keep|preserve|root canal)\b/i) &&
    (!includeSmoking || has(/\b(?:smok\w*|cigarettes?|tobacco|packs?)\b/i,
                            /\b(?:smok\w*|cigarettes?|packs?|tobacco)\b/i));
}

// Return undefined only for criteria handled by the general evidence rules.
// These decisions validate model proposals; they do not generate new grades.
export function supportsSpecificCriterion(
  name: string,
  messages: FacultyEvaluationMessage[],
  learnerMessages: FacultyEvaluationMessage[],
  patientIds: string[],
): boolean | undefined {
  const pain = supportsPainHistory(name, messages, learnerMessages, patientIds);
  if (pain !== undefined) return pain;
  if (name === "asked-about-general-medication-allergies" ||
      name === "elicited-access-and-tooth-goal" || name === "elicited-access-smoking-and-goal") {
    const learners = new Set(learnerMessages.map(m => m.id));
    const patients = new Set(patientIds);
    if (name === "asked-about-general-medication-allergies") {
      return !!medicationAllergyExchange(messages, learners, patients);
    }
    return elicitedAllTopics(messages, learners, patients, name === "elicited-access-smoking-and-goal");
  }

  const parts = learnerMessages.flatMap(m => sentences(m.content));
  const statements = parts.filter(s => !ask(s) && !/\b(?:you said|previously|last time|was told)\b/i.test(s));
  switch (name) {
    case "recognized-wbc-neutrophilia": {
      // C2-EX-005 is a stated lab finding. Shared words in the item title
      // (e.g. "with") and descriptions of infection alone cannot support it.
      const count = /\b(?:wbc(?: count)?|white (?:(?:blood )?cell )?count|leukocyte count)\s*(?:is|was|of|at|shows?|:|=)?\s*(\d+(?:[.,]\d+)?)\b/gi;
      const differential = /\b(?:neutrophil(?:ic|s)?[- ](?:predominant|predominance|predominate|leukocytosis)|neutrophilia|(?:mostly|predominantly|mainly) neutrophils|(?:raised|elevated|high) neutrophils?|neutrophils? (?:are |is )?(?:high|elevated|predominant))\b/i;
      const findings = statements.filter(s =>
        !/\b(?:no|not|never|without|normal|negative|absent|unlikely|\w+n't|if|could|might|possibly|possible|maybe|whether|check|test for|order|look for|rule out|expect|would)\b/i.test(s));
      const counts = findings.flatMap(s => [...s.matchAll(count)].map(m => m[1]));
      if (counts.some(value => !/^(?:14\.8|14,?800)$/.test(value))) return false;
      return findings.some(s => differential.test(s)) &&
        (counts.length > 0 || findings.some(s => /\bleukocytosis\b/i.test(s)));
    }
    case "recognized-ct-abscess-cellulitis": {
      // This imaging item is separate from the rubric's diagnosis item.
      const findings = statements.filter(s =>
        !/\b(?:rule out|might|possible|look for|check for|if|whether|order|request)\b/i.test(s));
      const positive = (term: RegExp) => findings.some(s => {
        const at = s.search(term);
        return at >= 0 && !/\b(?:no|not|without|negative for|ruled out|doesn't)\b[^.,;]*$/i.test(s.slice(0, at));
      });
      return findings.some(s => /\b(?:ct|scan|imaging|tomography)\b/i.test(s)) &&
        positive(/\b(?:abscess|fluid collection)\b/i) && positive(/\bcellulitis\b/i);
    }
    case "explained-temporary-pain-relief":
      return statements.some(s => block.test(s)) && statements.some(s =>
        /\b(?:temporar(?:y|ily)|short[- ]term|wears? off|lasts? (?:only |for )?(?:a few|\d+|several) hours?)\b/i.test(s) &&
        /\b(?:block|pain|relief|numb\w*|an[ae]?esthe\w*|shot|injection|it|this)\b/i.test(s) &&
        !/\b(?:not|never|no|\w+n't)\s+(?:provide |give |be )?(?:temporary|short[- ]term|wear off)/i.test(s));
    case "explained-antibiotics-not-indicated":
      return explainsAntibiotics(statements, false);
    case "explained-when-antibiotics-indicated":
      return explainsAntibiotics(statements, true);
    case "explained-antibiotics-do-not-resolve-source":
      return statements.some(s => noAntibioticBenefit.test(s) &&
        /\b(?:fix|treat|resolve|cure|remove|eliminate|address)\b/i.test(s) &&
        /\b(?:cause|source|tooth|problem|infection|underlying)\b/i.test(s));
    case "offered-dental-anesthesia":
    case "offered-appropriate-mandibular-local-anesthesia":
    case "selected-mandibular-anesthesia":
    case "selected-inferior-alveolar-block":
    case "selected-recommended-local-anesthetic-concept":
      return parts.some(s => block.test(s) && offer.test(s) && !refusal.test(s) &&
        !/\b(?:discuss|consider|ask about|read about|decide whether|had before)\b/i.test(s) &&
        (name === "offered-dental-anesthesia" || !/\b(?:upper|infraorbital|maxillary)\b/i.test(s)) &&
        (name !== "selected-inferior-alveolar-block" || /\b(?:ianb|inferior alveolar)\b/i.test(s)));
    default:
      return undefined;
  }
}
