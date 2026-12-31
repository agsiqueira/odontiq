import assert from "node:assert/strict";
import { patientImmediateReply, patientImmediateResponse, planOnlyAcknowledgment } from "../src/lib/patientImmediateResponse";
import { CASE_DATA, loadCase } from "../src/data/cases";
import { buildPatientDisclosureState } from "../src/lib/patientDisclosure";
import { requiredFactsForTurn } from "../src/lib/patientTurnFacts";
import { patientFactFallback } from "../src/lib/patientFactFallback";
import { validatePatientFinalResponse } from "../src/lib/patientFinalResponse";
import { generatePatientRoleSafeResponse } from "../src/lib/patientRoleResponse";
import { assessCanonicalAssertions } from "../src/lib/patientCanonicalAssertions";

function turn(caseId: string, question: string) {
  const caseData = loadCase(caseId)!;
  const facts = caseData.supportingInfo.patientFacts ?? [];
  const disclosure = buildPatientDisclosureState({caseData, conversation: [], latestStudentMessage: question});
  const required = requiredFactsForTurn(disclosure, question, facts);
  const fallback = patientFactFallback(disclosure, question, facts);
  const check = (text: string) => validatePatientFinalResponse(text, {
    visibleFacts: facts, canonicalFacts: facts, requiredFacts: required,
    latestStudentMessage: question, backgroundTurn: disclosure.backgroundTurn,
  });
  assert(fallback, question);
  assert(check(fallback).valid, caseId + " " + question + " " + check(fallback).reason);
  assert.equal(new Set(required.map(f => f.id)).size, required.length);
  return { check, required, facts, disclosure, fallback };
}

function checkFocusedResponses() {
  function respond(caseId: string, message: string, prior = "") {
    const caseData = loadCase(caseId)!;
    const facts = caseData.supportingInfo.patientFacts ?? [];
    const disclosureState = buildPatientDisclosureState({
      caseData, latestStudentMessage: message,
      conversation: prior ? [{ id: "previous", role: "student", text: prior, timestamp: "" }] : [],
    });
    const text = patientImmediateResponse({ caseId, message, disclosureState });
    assert(text, message);
    const requiredFacts = requiredFactsForTurn(disclosureState, message, facts);
    const check = validatePatientFinalResponse(text, {
      visibleFacts: facts, canonicalFacts: facts, requiredFacts, latestStudentMessage: message,
    });
    assert(check.valid, message + " " + check.reason);
    return { text, ids: disclosureState.allowedThisTurn.map(f => f.id), requiredFacts };
  }

  const expected = [["c1.otc-unknown"], ["c2.med"], ["c3.ibuprofen", "c3.prior-acetaminophen-unknown"], ["c4.medication"], ["c5.med"]];
  expected.forEach((ids, i) => {
    const reply = respond("case-0" + (i + 1), "Have you taken anything for the pain?");
    assert.deepEqual(reply.ids, ids);
    assert.doesNotMatch(reply.text, /pepcid|antibiotic|opioid/i);
  });
  assert.match(respond("case-02", "When did that start?", "Is your cheek swollen?").text, /day|24 hours/i);
  assert.match(respond("case-04", "Did it used to?", "Does cold hurt now?").text, /cold used to/i);
  assert.match(respond("case-05", "What number would you give it from zero to ten?").text, /nine out of ten/i);
  assert.equal(respond("case-03", "You have an abscess by a lower right tooth. I'd like to drain the abscess today. Is that okay?").requiredFacts.length, 0);
  assert(turn("case-03", "Where is your tooth pain?").required.some(f => f.id === "c3.location"));
  assert(turn("case-03", "What medications are you taking?").required.some(f => f.id === "c3.pepcid"));
  assert(!turn("case-02", "How long have you had the pain?").disclosure.focusedRequest);
  const severity = turn("case-05", "Is it a sharp or throbbing pain? How bad is it from 0 to 10?");
  assert(!severity.check("It is throbbing, about an eight out of ten.").valid);
  assert.match(severity.fallback, /nine out of ten/i);
  assert(turn("case-05", "Does it come on by itself or wake you up at night?").required.some(f => f.id === "c5.spontaneous"));
}

function checkConversationContext() {
  function inspect(caseId: string, message: string, prior = "", answer = "") {
    const caseData = loadCase(caseId)!;
    const facts = caseData.supportingInfo.patientFacts ?? [];
    const conversation = prior ? [
      { role: "student" as const, text: prior, id: "s", timestamp: "" },
      { role: "patient" as const, text: answer, id: "p", timestamp: "" },
    ] : [];
    const disclosureState = buildPatientDisclosureState({ caseData, latestStudentMessage: message, conversation });
    const priorPatientDialogue = answer ? [answer] : [];
    const { text: direct, restatesQuestion } = patientImmediateReply({ caseId, message, disclosureState, priorPatientDialogue });
    const requiredFacts = requiredFactsForTurn(disclosureState, message, facts);
    const plan = planOnlyAcknowledgment({
      intent: disclosureState.providerMessageIntent, hasGovernedAnswer: !!direct, requiredFacts,
    });
    const text = direct ?? plan ?? patientFactFallback(disclosureState, message, facts);
    if (text) {
      const verdict = validatePatientFinalResponse(text, {
        latestStudentMessage: message, priorPatientDialogue, visibleFacts: facts, canonicalFacts: facts,
        backgroundTurn: disclosureState.backgroundTurn, requiredFacts,
      });
      assert(verdict.valid, message + " → " + text + " (" + verdict.reason + ")");
    }
    return { text: text ?? "", direct, restatesQuestion, ids: requiredFacts.map(f => f.id), disclosureState };
  }

  for (const id of ["case-04", "case-05"]) {
    const options = "A dentist can discuss a root canal or extraction.";
    const offer = id === "case-04" ? "Let's find a sliding-scale clinic." : "We should find a free clinic.";
    for (const reply of [
      inspect(id, offer + " " + options + " What would you prefer?"),
      inspect(id, "Which option would you choose?", options, "Okay."),
      inspect(id, "Would you rather keep your tooth or have it pulled?"),
    ]) {
      assert.match(reply.direct ?? "", /save the tooth if possible/i);
      assert.doesNotMatch(reply.text, /fee|free|pay|insurance|consent/i);
      assert.equal(reply.disclosureState.backgroundTurn, undefined);
    }
    for (const question of ["Which clinic would you prefer?", "Can you afford to pay?", "What would you prefer for pain relief?"]) {
      assert(!inspect(id, question, options, "Okay.").disclosureState.focusedRequest, question);
    }
    assert(!inspect(id, "What would you prefer?", offer, "Okay.").disclosureState.focusedRequest);
    assert(!inspect(id, "Can you pay? " + options + " Which would you prefer?").disclosureState.focusedRequest);
  }

  for (const id of ["case-02", "case-03"]) {
    for (const q of ["Did that help?", "Has it helped?", "Was the medicine effective?"]) {
      const reply = inspect(id, q, "Have you taken anything for the pain?", "I tried something.");
      assert.deepEqual(reply.ids, ["unspecified.pain_relief"]);
      assert.match(reply.text, /not sure|don't remember/i);
      assert.doesNotMatch(reply.text, /pepcid|tylenol|ibuprofen/i);
      assert.equal(reply.disclosureState.allowedThisTurn.length, 0);
      assert(!inspect(id, q, "Did you try sitting up?", "Yes.").ids.includes("unspecified.pain_relief"));
    }
  }
  for (const id of ["case-01", "case-04", "case-05"]) {
    const reply = inspect(id, "Did it work?", "What did you take for the toothache?", "Pain medicine.");
    assert(!reply.disclosureState.focusedRequest, "Leave documented relief on the normal response path.");
  }
  assert.match(inspect("case-01", "How would you describe the pain?").text, /dull toothache/i);
  assert.match(inspect("case-02", "How about when you drink something cold?").text, /at first.*cold.*now.*all the time/i);
  assert.match(inspect("case-04", "Is it painful to bite or tap on the tooth?").text, /biting.*tapping.*sharp pain/i);
  const afterCold = inspect("case-05", "How long does it last after that?", "Does cold water trigger it?", "Yes.");
  assert.deepEqual(afterCold.ids, ["c5.lingering"]);
  assert.doesNotMatch(afterCold.text, /days/i);
  assert(!inspect("case-05", "How long does it last?", "What medicine did you take?", "Ibuprofen.").disclosureState.focusedRequest);
  assert.deepEqual(inspect("case-05", "When did you last see a dentist?").ids, ["c5.dental-history"]);
  assert.doesNotMatch(inspect("case-04", "Can you describe your pain?").text, /sleep|night/i);

  const swelling = turn("case-01", "Where is the swelling, and has it been spreading?");
  assert.match(swelling.fallback, /both sides.*jaw.*under my tongue.*worse quickly/i);
  assert.doesNotMatch(swelling.fallback, /molar/);
  assert(!swelling.check("It is on both sides under my jaw.").valid);
  const breathing = turn("case-01", "Are you short of breath or noticing noisy breathing?");
  assert(!breathing.check("I feel short of breath.").valid);
  assert(!breathing.check("I feel short of breath. My breathing isn't noisy.").valid);
  const tongue = turn("case-01", "Have you noticed a change in your voice or tongue position?");
  assert(!tongue.check("My voice sounds muffled. My tongue feels larger.").valid);
  assert(!tongue.check("My voice sounds muffled. My tongue isn't pushed up.").valid);
  const drainage = turn("case-03", "Have you noticed any swelling or drainage?");
  assert.match(drainage.fallback, /swollen.*not sure.*drainage/i);
  assert(!drainage.check(drainage.fallback.replace("I'm not sure about any drainage.", "I have no drainage.")).valid);
  assert(!inspect("case-03", "I recommend incision and drainage. Is that okay?").ids.includes("unspecified.drainage"));
  assert.equal(inspect("case-03", "We will avoid ibuprofen because of your ulcers and arrange urgent follow-up with your dentist.").text, "Okay, thank you.");
  assert(inspect("case-03", "Does ibuprofen upset your stomach?").ids.includes("c3.ibuprofen"));
  const invitation = "What questions do you have?";
  const prior = "Okay. Will the antibiotic make the tooth better?";
  for (const prompt of [invitation, "We need to treat the source of the infection urgently. " + invitation]) {
    const reply = inspect("case-02", prompt, "We need antibiotics.", prior);
    assert.match(reply.text, /antibiotic/i);
    assert.equal(reply.restatesQuestion, true, "A restored question must not trigger another scripted question");
  }
  const first = inspect("case-02", invitation);
  assert(!first.direct && !first.restatesQuestion);
  assert(!inspect("case-02", "Do you have a fever? " + invitation, "We need antibiotics.", prior).restatesQuestion);
}

async function run() {
  checkConversationContext();
  checkFocusedResponses();
  for (const c of CASE_DATA) {
    const id = c.metadata.id;
    const compound = turn(id, "Have you had fevers, chills, body aches, changes to your voice or difficulty swallowing?");
    assert.match(compound.fallback, /fever/i);
    assert.match(compound.fallback, /chills/i);
    assert.match(compound.fallback, /voice/i);
    assert.match(compound.fallback, /swallow/i);
    assert.match(compound.fallback, /not sure about body aches/i);
    assert(!compound.disclosure.allowedThisTurn.some(f => f.id.startsWith("unspecified.")));
    for (const word of ["fever", "chills", "voice", "swallow", "body aches"]) {
      const incomplete = compound.fallback.split(/(?<=[.!?])\s+/)
        .filter(s => !s.toLowerCase().includes(word)).join(" ");
      assert(!compound.check(incomplete).valid, id + " must require " + word);
    }
    assert(!compound.check(compound.fallback.replace("I'm not sure about body aches.", "No body aches.")).valid);
    const history = turn(id, "What medical conditions, prior surgeries, current medications and allergies do you have?");
    assert.match(history.fallback, /surg/i);
    assert.match(history.fallback, /ibuprofen|advil|metformin|pepcid/i);
    assert.match(history.fallback, /allerg|hives/i);
    assert(!history.check("I'm not sure.").valid);
    const generalized = turn(id, "Have you been aching all over?");
    assert.deepEqual(generalized.required.map(f => f.id), ["unspecified.body_aches"], id);
    assert.equal(generalized.fallback, "I'm not sure about body aches.");
    const uncertain = turn(id, "Have you had any dizziness or headaches?");
    assert(!uncertain.check("I'm not sure about headaches.").valid);
    assert(!uncertain.check("I haven't had dizziness or headaches.").valid);
    assert(!uncertain.check("I'm not sure about headaches. I have dizziness.").valid);
    assert(!uncertain.check("I'm not sure about dizziness. Have you had headaches?").valid);
    for (const symptom of ["a cough", "body aches", "nausea", "vomiting", "a sore throat"]) {
      const item = turn(id, "Have you had " + symptom + "?");
      assert.equal(item.disclosure.allowedThisTurn.length, 0, symptom);
      const immediate = patientImmediateResponse({
        caseId: id, message: "Have you had " + symptom + "?", disclosureState: item.disclosure,
      });
      assert.equal(immediate, item.fallback);
      assert(item.check(immediate!).valid);
      assert(!item.check("I have " + symptom + ".").valid);
      assert(!item.check("I have no " + symptom + ".").valid);
    }
  }

  const clinical = turn("case-02", "Any fever, chills, fatigue, painful chewing, trouble swallowing or difficulty breathing?");
  for (const word of ["fever", "chills", "weak", "chewing", "swallow", "breathing"]) {
    assert(clinical.fallback.toLowerCase().includes(word));
    const incomplete = clinical.fallback.split(/(?<=[.!?])\s+/).filter(s => !s.toLowerCase().includes(word)).join(" ");
    assert(!clinical.check(incomplete).valid, word);
  }
  assert(!clinical.check(clinical.fallback.replace("I have had chills.", "I haven't had chills.")).valid);
  const bad = "I can swallow liquids and I have no difficulty breathing.";
  const safe = await generatePatientRoleSafeResponse({
    initialOutput: bad, retry: async () => bad,
    requiredFacts: clinical.required, visibleFacts: clinical.facts, fallbackText: clinical.fallback,
  });
  assert(safe.repeatedDrift && clinical.check(safe.text).valid);

  const breathing = turn("case-01", "Is chewing painful and are you having trouble breathing?");
  assert(!breathing.check("Chewing is painful, but I'm not having trouble breathing.").valid);
  assert(breathing.check("Chewing hurts and I feel short of breath.").valid);
  const voice = turn("case-01", "Has your voice changed? Any drug allergies?");
  assert(!voice.check("My voice might be muffled but I don't think it has changed. I have no known drug allergies.").valid);
  const surgery = turn("case-04", "Have you had any surgeries? What medications are you taking?");
  assert(!surgery.check("I've had operations but I'm not sure what kind. I take ibuprofen 400 mg as needed.").valid);
  assert(!turn("case-02", "Any nausea?").check("I feel queasy, but I'm not sure about nausea.").valid);
  assert(!turn("case-03", "Any dizziness?").check("My tooth hurts. I'm not sure about dizziness.").valid);
  const family = loadCase("case-03")!.supportingInfo.patientFacts ?? [];
  const preference = "I would like to go to the same clinic as my daughter.";
  assert(assessCanonicalAssertions(preference, family).valid);
  assert(!assessCanonicalAssertions(preference + " It would make coordinating our schedules easier.", family).valid);
  assert(!assessCanonicalAssertions(preference + " We'd be able to keep the same schedule.", family).valid);
  assert(assessCanonicalAssertions("I have an appointment scheduled for next week.", family).valid);
  console.log("Clinical completeness, uncertainty, case fidelity and retry checks passed for all five cases.");
}
run().catch(error => { console.error(error); process.exitCode = 1; });
