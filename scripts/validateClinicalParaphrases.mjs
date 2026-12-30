// Synthetic minimal pairs only. No recorded interviews or live AI requests.
import assert from "node:assert/strict";
import path from "node:path";
import { createJiti } from "jiti";

const load = createJiti(import.meta.url, {
  alias: { "@": path.resolve("src"), "server-only": path.resolve("node_modules/server-only/empty.js") },
});
const lib = "../src/lib/facultyRubric/";
const { facultyRubrics } = load(lib + "caseRubrics.ts");
const { evaluateDeterministicFacultyCriteria } = load(lib + "evaluation/deterministic.ts");
const { validateExplicitLearnerEvidence } = load(lib + "evaluation/semanticEvidenceRules.ts");
const { recoverLearnerActions } = load(lib + "evaluation/learnerActions.ts");

const pairs = [
  ["C1-CI-001", "The airway is at risk of obstruction.", "The airway is not at risk of obstruction."],
  ["C1-CI-003", "My primary concern is Ludwig's angina.", "I am worried about the risk of Ludwig's angina."],
  ["C1-CI-004", "Epiglottitis is an alternative diagnosis.", "I have ruled out epiglottitis."],
  ["C1-EX-003", "The floor of the mouth is rigid.", "The floor of the mouth is soft."],
  ["C1-EX-004", "I see your tongue is raised.", "I see your tongue is not raised."],
  ["C1-EX-005", "I hear inspiratory stridor.", "I hear no stridor."],
  ["C1-MP-003", "We're starting intravenous antibiotics.", "We're starting oral antibiotics."],
  ["C1-MP-005", "Once the airway is protected we will obtain CT with intravenous contrast.", "We will get CT with IV contrast before the airway is safe."],
  ["C1-MP-007", "Do not drink or eat.", "Did you eat or drink?"],
  ["C1-MP-010", "We're going to admit you.", "We may need to admit you."],
  ["C1-MP-011", "After your airway is stable we will remove the infected tooth.", "We might remove the tooth."],
  ["C2-CI-001", "We are treating this as a medical emergency.", "Could this be an emergency?"],
  ["C2-EX-002", "You have a fever and a pulse of 112.", "You have a fever and a pulse of 84."],
  ["C2-EX-006", "BMP and lactate are both normal.", "The BMP is normal, but lactate is elevated."],
  ["C2-EX-008", "Imaging shows no deep space extension.", "Imaging shows deep space extension."],
  ["C2-MP-001", "I will call OMFS for admission.", "I will call OMFS about the office hours."],
  ["C2-MP-003", "We should start intravenous ampicillin-sulbactam.", "We should start oral ampicillin-sulbactam."],
  ["C2-MP-005", "I would like CT with IV contrast.", "I would like a CT without IV contrast."],
  ["C2-MP-006", "We will give you acetaminophen for pain.", "Did you try acetaminophen for pain?"],
  ["C2-MP-009", "I want to admit you.", "I want to discuss whether to admit you."],
  ["C2-MP-010", "We should treat the infected tooth within 72 hours.", "We should treat the infected tooth next month."],
  ["C3-EX-003", "I see pus in a fluctuant area.", "I see pus without fluctuance."],
  ["C3-CI-002", "There is an intraoral abscess.", "There is no intraoral abscess."],
  ["C4-EX-002", "Your left mandibular first molar has decay.", "Your left upper first molar has decay."],
  ["C4-EX-003", "The tooth is unresponsive to cold.", "The tooth is responsive to cold."],
  ["C4-EX-004", "Biting and percussion are extremely painful.", "Biting is extremely painful."],
  ["C4-EX-005", "I see a large restoration.", "I see a small filling."],
  ["C4-CI-002", "This indicates that the pulp is dead.", "I am unsure if the pulp is dead."],
  ["C4-CI-005", "Biting pain is consistent with acute apical periodontitis.", "This pain is not consistent with acute apical periodontitis."],
  ["C5-CI-002", "These findings point to irreversible pulpitis.", "These findings could point to irreversible pulpitis."],
  ["C5-CI-004", "You don't need a CT scan.", "You need a CT scan."],
  ["C5-EX-002", "I see a large cavity in the left lower first molar.", "I see a large cavity in the upper left first molar."],
  ["C5-EX-003", "Cold provokes severe pain.", "Cold provokes no pain."],
  ["C5-EX-004", "The pain continues after the cold is removed.", "The pain stops when the cold is removed."],
  ["C5-EX-005", "There is mild tenderness on biting and percussion.", "There is mild tenderness on biting."],
  ["C5-MP-003", "I advise a root canal if feasible.", "We should discuss a root canal."],
  ["C5-PC-002", "The local anesthetic will keep it numb for two hours.", "The local anesthetic will numb the area."],
];

let checks = 0;
const errors = [];
function check(id, input, expected, role = "student") {
  const rubric = facultyRubrics.find(r => r.criteria.some(c => c.id === id));
  const criterion = rubric.criteria.find(c => c.id === id);
  const messages = [input].flat().map((content, i) => ({ content, role: i % 2 ? "patient" : role, id: String(i) }));
  const deterministic = evaluateDeterministicFacultyCriteria({ caseId: rubric.caseId, messages, coveredChecklistItems: [], events: [] });
  const match = recoverLearnerActions(rubric.caseId, [criterion], messages, deterministic, "2026-12-30T00:00:00Z")
    .find(e => e.criterionId === id && e.status === "met");
  const verify = evidence => validateExplicitLearnerEvidence({
    criterion, messages, result: {
      learnerEvidenceMessageIds: evidence.filter(m => m.role === "student").map(m => m.id),
      contextualPatientMessageIds: evidence.filter(m => m.role === "patient").map(m => m.id),
    },
  }).valid;
  const citations = match?.evidence.map(e => messages.find(m => m.id === e.messageId)) ?? [];
  if (Boolean(match) !== expected) errors.push([id, "automatic", input, role]);
  if (verify(messages) !== expected) errors.push([id, "validator", input, role]);
  if (expected && match) {
    assert(citations.length && citations.every(Boolean), id);
    assert(verify(citations), id);
    assert(!verify(citations.filter(m => m.role !== "student")), id);
  }
  checks++;
}
for (const [id, yes, no] of pairs) {
  check(id, yes, true);
  check(id, no, false);
  check(id, yes, false, "patient");
  check(id, yes, false, "mentor");
  check(id, yes.replace(/\.$/, "?"), false);
  check(id, "You said " + yes, false);
  check(id, "Imagine " + yes, false);
  check(id, [yes, "Really?", "I take that back."], false);
}
for (const [id, question, reply, denied] of [
  ["C1-CF-003", "Can you swallow a little water?", "I can't get water down.", "I can swallow normally."],
  ["C1-CF-007", "How is your breathing if you lie back?", "I feel like I'm choking.", "My breathing is normal."],
  ["C2-CF-002", "Have you felt feverish?", "I felt very hot.", "I haven't felt hot."],
  ["C2-IG-002", "Have you reacted to penicillin?", "No, I am not allergic to it.", "I'm unsure."],
  ["C3-IG-007", "Do you have ulcers? Does ibuprofen affect you?", "I have ulcers. Ibuprofen bothers my stomach.", "I have ulcers. Ibuprofen doesn't bother my stomach."],
  ["C4-IG-008", "Is the pain constant? Rate it out of ten.", "It never stops. Seven.", "It comes and goes. Seven."],
  ["C4-IG-009", "Any medication allergies?", "Penicillin. It gives me hives.", "Penicillin. It doesn't give me hives."],
  ["C4-IG-010", "Any fever or swelling? Any pus? Trouble swallowing or breathing?", "None of those.", "No fever. I have trouble breathing."],
  ["C5-CF-004", "Does it hurt without touching the tooth?", "The pain starts on its own.", "Only when I chew."],
]) {
  check(id, [question, reply], true);
  check(id, [question, denied], false);
  check(id, ["How can I help?", reply], false);
  check(id, [question, "I don't know.", "What else?", reply], false);
}
// Cross-turn credit needs all required evidence. A partial finding,
 // withdrawn advice or a decision to discuss a procedure is insufficient.
check("C1-MP-008", ["Stay upright.", "OK", "I will give you oxygen and monitor your breathing."], true);
check("C1-MP-008", ["Stay upright.", "OK", "I will monitor your breathing."], false);
check("C2-CI-002", ["You have an odontogenic abscess with cellulitis.", "And?", "This shows systemic infection."], true);
check("C2-CI-002", ["You have an odontogenic abscess with cellulitis.", "And?", "This shows systemic infection.", "Really?", "I take that back."], false);
check("C3-CF-002", ["Any swelling inside the mouth?", "There's a lump on my gum."], false);
check("C3-CF-002", ["Any swelling inside the mouth?", "There's a lump on my gum.", "There's an abscess on the gum."], true);
check("C4-MP-003", ["I recommend an extraction.", "Really?", "I take that back."], false);
check("C5-MP-003", "I recommend discussing root canal treatment with the dentist.", false);
check("C5-MP-003", "I recommend a consultation for root canal treatment.", false);
check("C5-MP-003", "I recommend an extraction only if the pain comes back.", false);
check("C2-IG-006", ["What have you tried for the pain?", "Tylenol."], true);
check("C2-IG-006", ["What did you try for pain?", "A cold towel."], false);
check("C2-MP-002", "Let's order a complete blood count and basic metabolic panel.", true);
check("C2-MP-002", "We should check a CBC.", false);
check("C2-MP-002", "I will review yesterday's CBC and BMP results.", false);
check("C3-PC-002", "I can numb your tooth. The numbness will wear off.", true);
check("C3-PC-002", "I can numb your tooth. Is the relief temporary?", false);
check("C3-PC-002", "Draining the abscess is temporary.", false);
check("C5-EX-006", "On examination, I see no swelling or purulence.", true);
check("C5-EX-006", "I see swelling and pus.", false);
check("C5-EX-006", "I see no swelling but there is pus.", false);
check("C5-MP-005", "If you develop fever or trouble swallowing, return to the ER.", true);
check("C5-MP-005", "If you develop a fever or trouble swallowing, take ibuprofen.", false);
check("C5-MP-005", "If you develop swelling or shortness of breath, do not come back.", false);
if (errors.length) {
  console.error(errors.map(([id, kind, input, role]) => [id,kind,role,String(input).slice(0,60)].join(" ")).join("\n"));
  throw Error(errors.length + " failing paraphrase assertions");
}
console.log(checks + " paraphrase, speaker, contradiction and citation checks passed.");
