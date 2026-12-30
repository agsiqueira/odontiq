// Synthetic exchanges only. Run with npm run validate:grading.
import assert from "node:assert/strict";
import path from "node:path";
import { createJiti } from "jiti";
const load = createJiti(import.meta.url, {
  alias: { "@": path.resolve("src"), "server-only": path.resolve("node_modules/server-only/empty.js") },
});
const lib = "../src/lib/facultyRubric/";
const { facultyRubrics } = load(lib + "caseRubrics.ts");
const { evaluateDeterministicFacultyCriteria } = load(lib + "evaluation/deterministic.ts");
const { validateExplicitLearnerEvidence, validateTargetedSemanticEvidence } = load(lib + "evaluation/semanticEvidenceRules.ts");
const turns = lines => lines.map((content, i) => ({
  id: "t" + i, role: i % 2 ? "patient" : "student", content,
}));
let count = 0;
function check(id, lines, expected = []) {
  const caseId = "case-0" + id[1];
  const rubric = facultyRubrics.find(c => c.caseId === caseId);
  const messages = turns(lines);
  const criterion = rubric.criteria.find(c => c.id === id);
  const hit = evaluateDeterministicFacultyCriteria({ caseId, messages, events: [], coveredChecklistItems: [] }).find(r => r.criterionId === id);
  const context = id + " " + JSON.stringify(lines);
  assert.deepEqual(hit?.evidence.map(e => e.messageId) ?? [], expected.map(n => "t" + n), context);
  if (hit) assert.equal(hit.status, "met");
  function supported(positions) {
    const result = {
      learnerEvidenceMessageIds: positions.filter(n => !(n % 2)).map(n => "t" + n),
      contextualPatientMessageIds: positions.filter(n => n % 2).map(n => "t" + n),
    };
    const explicit = validateExplicitLearnerEvidence({ criterion, messages, result });
    const targeted = validateTargetedSemanticEvidence({ criterionId: id, criterionName: criterion.name, messages, result });
    assert.equal(explicit.valid, targeted.valid, context);
    return explicit.valid;
  }
  assert.equal(supported(messages.map((_, i) => i)), expected.length > 0, context);
  if (expected.length) {
    assert(supported(expected), context);
    for (const n of expected) assert(!supported(expected.filter(v => v !== n)), context);
  }
  count++;
}
const two = [0, 1], four = [0, 1, 2, 3];
// Reports must link the credited student action and its answer, even when
// the model omits them. A broad invitation with the same reply earns nothing.
const airway = ["Have you felt short of breath?", "I am short of breath."];
const lying = ["What about lying down?", "It's worse when I lie flat."];
const stomach = ["Any medical conditions?", "I have stomach ulcers."];
const drug = ["Have you tried ibuprofen?", "Ibuprofen upsets my stomach."];
const focus = ["Which tooth hurts?", "My back tooth hurts."];
const travels = ["Does it go anywhere else?", "It goes to my right ear."];
const signs = ["Any fever, swelling or drainage?", "No fever, swelling or drainage."];
const clear = ["Any difficulty breathing or swallowing?", "No difficulty breathing or swallowing."];
const normal = ["Any voice changes or trouble opening your mouth?", "My voice is normal. I can open my mouth normally."];
const reactions = ["Any allergies?", "Penicillin gives me hives."];
const course = ["When did the pain start? Did it go away and then return?", "The pain stopped and came back. It's been back for five days."];
const probes = [
  ["C1-IG-007", [...airway, ...lying]], ["C1-CF-007", [...airway, ...lying]],
  ["C1-CF-001", airway], ["C1-CF-003", ["Can you swallow water?", "I can't swallow normally."]],
  ["C1-CF-005", ["Is your voice different?", "My voice sounds muffled."]],
  ["C1-IG-008", ["Any drooling?", "I've been drooling."]],
  ["C1-CF-006", ["Trouble handling saliva?", "I can't swallow my saliva."]],
  ["C2-IG-002", ["Any medical conditions, allergies or current medications?", "I am not allergic to penicillin."]],
  ["C2-IG-006", ["What medications are you taking?", "I take ibuprofen."]],
  ["C2-IG-007", ["How long has the pain lasted?", "For a week."]],
  ["C2-IG-008", ["Have you been feeling tired?", "Yes, very tired."]],
  ["C2-CF-002", ["Any fever?", "I've felt feverish."]],
  ["C2-CF-003", ["Is your face swollen?", "My cheek has been swelling."]],
  ["C2-CF-006", ["Any chills?", "I have chills.", "Any weakness?", "I'm weak."]],
  ["C3-IG-002", ["Are you allergic to any medicines?", "None."]],
  ["C3-IG-006", drug], ["C3-IG-007", [...stomach, ...drug]],
  ["C3-IG-008", [...focus, ...travels]], ["C3-IG-009", [...clear, ...normal]],
  ["C4-IG-002", reactions], ["C4-IG-006", ["Which medicines do you take?", "None."]],
  ["C4-IG-007", course], ["C4-IG-009", reactions], ["C4-IG-010", [...signs, ...clear]],
  ["C4-PC-005", ["Can you afford dental treatment?", "I need a sliding scale."]],
];
for (const [id, lines] of probes) {
  check(id, lines, lines.length === 2 ? two : four);
  check(id, lines.map((s, i) => i % 2 ? s : "Anything else?"));
}
check("C1-CF-007", lying);
check("C1-IG-007", [...airway, ...stomach, ...lying]);
check("C1-CF-007", [...airway, "Is your pain worse lying flat?", "It gets worse."]);
check("C1-CF-001", ["Are you short of breath?", "No, I'm not short of breath."]);
check("C1-CF-003", ["Any issues swallowing?", "No trouble swallowing."]);
check("C1-CF-003", ["Do you have trouble swallowing?", "I'm not sure."]);
check("C1-CF-005", ["Any change in voice?", "I haven't had a muffled voice."]);
check("C1-CF-006", ["Any drooling?", "No drooling."]);
check("C1-CF-006", ["If you develop drooling, call us.", "I am drooling."]);
check("C1-CF-006", ["Has your mother been drooling?", "She is drooling."]);
check("C2-IG-002", ["Any drug allergies?", "I have no known medication allergies."]);
check("C2-IG-002", ["Are you allergic to penicillin?", "I'm not sure."]);
check("C2-IG-002", ["Have you taken penicillin?", "I am not allergic to penicillin."]);
check("C2-IG-002", ["Any food allergies?", "I'm allergic to penicillin."]);
check("C2-IG-002", ["Are you allergic to penicillin?", "No."], two);
check("C2-IG-007", ["How long have you been taking antibiotics?", "I've had tooth pain for a week."]);
check("C2-CF-002", ["Any chills?", "I've had fever and chills."]);
check("C2-CF-003", ["Any swelling?", "My face is not swollen."]);
check("C2-CF-006", ["Any chills or fatigue?", "I'm tired but no chills."]);
check("C3-IG-007", drug);
check("C3-IG-007", [...stomach, "Have you tried Motrin?", "Motrin doesn't upset my stomach."]);
check("C3-IG-008", [...focus, ...drug, ...travels]);
check("C3-IG-008", ["Does the pain spread?", "It goes to my left ear."]);
check("C3-IG-008", ["Does the pain spread?", "It travels to my right ear."], two);
check("C3-IG-009", clear);
check("C3-IG-009", [...clear, "Voice or mouth opening problems?", "My voice is normal. I cannot open my mouth."]);
check("C4-IG-007", [course[0], "The pain stopped and came back."]);
check("C4-IG-007", [course[0], "The pain has been constant for five days."]);
check("C4-IG-009", ["Any allergies?", "I get hives from sulfa."]);
check("C4-IG-009", ["Any allergies?", "Penicillin never gives me hives."]);
check("C4-IG-010", signs);
check("C4-IG-010", [...signs, clear[0], "I have no difficulty swallowing. I am short of breath."]);
check("C4-IG-010", [...signs, clear[0], "I have no difficulty swallowing. I'm not short of breath."], four);
check("C4-IG-010", [...signs, ...clear, "Anything else?", "Actually I have a fever."]);
check("C4-PC-005", ["When did you last see a dentist?", "I can't afford one."]);
check("C4-PC-005", ["I recommend a free clinic.", "I can afford that."]);
check("C1-CF-003", ["Can you swallow water?", "No."], two);
check("C1-CF-003", ["Can you swallow water?", "Yes."]);
check("C1-CF-003", ["Can you swallow and breathe?", "No."]);
check("C1-CF-001", ["Are you short of breath?", "Yes."], two);
check("C1-CF-001", ["Are you short of breath?", "No."]);
check("C1-CF-007", ["Is breathing harder when lying down?", "Yes."], two);
check("C1-CF-007", ["Does your breathing get worse lying down?", "My pain is worse but my breathing is fine."]);
check("C2-CF-002", ["Any fevers?", "Yes."], two);
check("C2-CF-002", ["Any fever or nausea?", "Yes."]);
check("C2-IG-002", ["What reaction did you have to penicillin?", "Yes."]);
check("C4-IG-007", [course[0], "The pain stopped but it never returned. I had pain for five days."]);
assert.equal(new Set(probes.map(([id]) => id)).size, 25);
console.log(count, "synthetic history and citation checks passed across cases 1–4.");
