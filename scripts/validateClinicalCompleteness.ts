import assert from "node:assert/strict";
import { patientImmediateResponse } from "../src/lib/patientImmediateResponse";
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

async function run() {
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
