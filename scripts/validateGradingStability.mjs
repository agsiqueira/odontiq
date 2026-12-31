// No external provider or student data. Run with npm run validate:grading.
import assert from "node:assert/strict";
import path from "node:path";
import { createJiti } from "jiti";
const load = createJiti(import.meta.url, {
  alias: { "@": path.resolve("src"), "server-only": path.resolve("node_modules/server-only/empty.js") },
});
const lib = "../src/lib/facultyRubric/";
const { facultyRubrics } = load(lib + "caseRubrics.ts");
const { evaluateDeterministicFacultyCriteria } = load(lib + "evaluation/deterministic.ts");
const { evaluateSemanticFacultyCriteria } = load(lib + "evaluation/semantic.ts");
const { validateExplicitLearnerEvidence } = load(lib + "evaluation/semanticEvidenceRules.ts");
const { finalizeMissingSupportedCriteria } = load(lib + "evaluation/finalization.ts");
const { scoreFacultyRubricEvaluations } = load(lib + "scoring.ts");
const ids = new Set();
let count = 0;
const transcript = lines => lines.map((content, i) => ({ content, id: "id-" + i, role: i % 2 ? "patient" : "student" }));
const input = (caseId, messages) => ({ caseId, messages, events: [], coveredChecklistItems: [] });

function check(id, lines, expected = []) {
  const caseId = "case-0" + id[1];
  const criterion = facultyRubrics.find(r => r.caseId === caseId).criteria.find(c => c.id === id);
  const messages = transcript(Array.isArray(lines) ? lines : [lines]);
  const label = id + " " + JSON.stringify(lines);
  const hit = evaluateDeterministicFacultyCriteria(input(caseId, messages)).find(e => e.criterionId === id);
  assert.deepEqual(hit?.evidence.map(e => e.messageId) ?? [], expected.map(i => messages[i].id), label);
  const accepted = citations => validateExplicitLearnerEvidence({
    criterion, messages, result: {
      learnerEvidenceMessageIds: citations.filter(m => m.role === "student").map(m => m.id),
      contextualPatientMessageIds: citations.filter(m => m.role === "patient").map(m => m.id),
    },
  }).valid;
  assert.equal(accepted(messages), expected.length > 0, label);
  for (const i of expected) {
    assert(!accepted(messages.filter((_, j) => j !== i)), label);
    const changed = messages.map((m, j) => j === i ? { ...m, role: "mentor" } : m);
    assert(!evaluateDeterministicFacultyCriteria(input(caseId, changed)).some(e => e.criterionId === id), label);
  }
  count++;
  ids.add(id);
}

const swelling = ["Where is the swelling?", "It's on both sides beneath my jaw."];
const focus = ["Which tooth hurts?", "My lower left molar."];
check("C1-CF-002", swelling, [0, 1]);
check("C1-CF-002", ["What brings you in?", swelling[1]]);
check("C1-CF-002", [swelling[0], "It's under my jaw on the left only."]);
check("C1-CF-002", [swelling[0], "I don't have swelling on both sides under my jaw."]);
check("C1-CF-002", ["Any swelling in your feet?", swelling[1]]);
check("C1-CF-002", [swelling[0], "Both cheeks by my eyes."]);
check("C1-IG-010", [...focus, "Has your swelling spread?", "It's getting worse."], [0, 1, 2, 3]);
check("C1-IG-010", [...focus, ...swelling, "How fast has it changed?", "My swelling is getting worse."], [0, 1, 2, 3, 4, 5]);
check("C1-IG-010", [...focus, ...swelling]);
check("C1-IG-010", ["Has the swelling spread?", "Yes, it's getting worse."]);
const plan = "We'll keep you upright, monitor your airway, give oxygen and call anesthesia and oral surgery now.";
for (const id of ["C1-MP-001", "C1-MP-002", "C1-MP-008", "C1-MP-009"]) {
  check(id, plan, [0]);
  check(id, ["Anything else?", plan]);
  check(id, "If you deteriorate, " + plan);
  check(id, "You said " + plan);
  check(id, "Should we keep you upright, monitor your airway, give oxygen and call anesthesia and oral surgery?");
}
check("C1-MP-001", "We need to maintain your airway.", [0]);
check("C1-MP-001", "We won't monitor your airway.");
check("C1-MP-001", "We will keep your airway open.", [0]);
check("C1-MP-001", "The swelling could compromise your airway.");
check("C1-MP-002", "I recommend an OMFS consult.", [0]);
check("C1-MP-002", "Have you seen an oral surgeon?");
check("C1-MP-008", "We will keep you upright and monitor oxygen levels.");
check("C1-MP-008", "I will give oxygen and keep you upright.");
check("C1-MP-008", ["Please sit up.", "OK.", "We will start oxygen and continuous monitoring."], [0, 2]);
check("C1-MP-009", "Consult ENT immediately.", [0]);
check("C1-MP-009", "I'm calling the airway team immediately.", [0]);
check("C1-MP-009", "I will call the pharmacy to refill your anesthesia medication.");
check("C1-MP-009", "We need to call the dentist about anesthesia.");
check("C1-MP-009", "I recommend local anesthesia.");
check("C1-MP-009", "We should discuss calling anesthesia.");
check("C1-MP-009", "I will call the anesthesia team tomorrow.");

const screen = ["Any trouble breathing or swallowing?", "I have no difficulty breathing. I can swallow water."];
for (const id of ["C2-IG-009", "C2-CF-007"]) {
  check(id, screen, [0, 1]);
  check(id, ["Anything else?", screen[1]]);
  check(id, ["Do you have trouble breathing?", "No trouble breathing."]);
  check(id, ["Any difficulty breathing?", "No.", "Can you swallow liquids?", "Yes, I can swallow liquids."], [0, 1, 2, 3]);
}
check("C2-IG-009", [screen[0], "I have trouble breathing and trouble swallowing."], [0, 1]);
check("C2-CF-007", [screen[0], "I have trouble breathing and trouble swallowing."]);
check("C2-CF-007", [...screen, "Any voice changes?", "My voice is hoarse."]);
check("C2-CF-007", [...screen, "Are you drooling?", "I am drooling."]);
check("C2-CF-007", [...screen, "Anything else?", "Actually I can't swallow."]);
check("C2-CF-007", [screen[0], "No difficulty breathing. I can only swallow liquids with difficulty."]);
const partial = "This looks like cellulitis from a dental infection with systemic symptoms.";
const complete = "You have an odontogenic abscess with cellulitis and systemic infection.";
check("C2-CF-005", partial, [0]);
check("C2-CF-005", "You have fever and tachycardia.", [0]);
check("C2-CF-005", "I see no systemic signs of infection.");
check("C2-CF-005", "Your tooth hurts.");
check("C2-CI-002", complete, [0]);
check("C2-CI-002", partial);
check("C2-CI-002", [partial, "I have a dental abscess."]);
check("C2-CI-002", ["You have a tooth abscess with cellulitis.", "What does that mean?", "It shows systemic involvement."], [0, 2]);
check("C2-CI-002", "Could this be a dental abscess with cellulitis and systemic infection?");
check("C2-CI-002", "You have a tooth abscess with cellulitis but no systemic infection.");
check("C2-CI-004", partial + " This could progress.", [0]);
check("C2-CI-004", "The infection may spread.", [0]);
check("C2-CI-004", "Could this infection spread?");
check("C2-CI-004", "There is no risk of the infection spreading.");
check("C2-CI-004", "I see a tooth infection. Your pain could worsen.");
check("C3-EX-002", "The exam shows a lower right molar abscess. Is that clear?", [0]);
check("C3-EX-002", "You have a right mandibular periapical abscess.", [0]);
check("C3-EX-002", "You have a lower left tooth infection.");
check("C3-EX-002", "Is it your lower right tooth?");
check("C3-EX-002", "You mentioned a lower right tooth.");
check("C4-MP-003", "You need a root canal or extraction. What do you prefer?", [0]);
check("C4-MP-003", "I advise root canal therapy as soon as possible.", [0]);
check("C4-MP-003", "I will discuss a possible extraction.");
check("C4-MP-003", "I recommend endodontic treatment.", [0]);
check("C4-MP-003", "Let's schedule dental care to discuss a root canal or extraction. What would you prefer?");
check("C4-MP-003", "We should not recommend extraction.");
check("C4-MP-003", "You can ask about a root canal.");
check("C4-MP-003", "Would you prefer an extraction?");

// A missing model result and an unsupported positive must have the same
// effect. Anchored statements must be removed from the provider request.
for (const [caseId, lines, expected, withheld] of [
  ["case-01", [...swelling, plan], ["C1-CF-002", "C1-MP-001", "C1-MP-002", "C1-MP-008", "C1-MP-009"], ["C1-IG-010"]],
  ["case-02", [...screen, partial + " This could progress."], ["C2-IG-009", "C2-CF-007", "C2-CF-005", "C2-CI-004"], ["C2-CI-002", "C2-EX-005"]],
  ["case-03", ["You have an abscess by a lower right molar."], ["C3-EX-002"], []],
  ["case-04", ["Let's discuss a root canal or extraction."], [], ["C4-MP-003"]],
]) {
  const messages = transcript(lines);
  const scores = [];
  for (const overclaim of [false, true]) {
    const evaluation = await evaluateSemanticFacultyCriteria({
      input: input(caseId, messages),
      generateText: async request => {
        const criteria = JSON.parse(request.messages[0].content).requestedCriteria;
        const results = criteria.filter(c => overclaim && withheld.includes(c.id)).map(c => ({
          criterionId: c.id, status: "met", confidence: 0.95,
          learnerEvidenceMessageIds: messages.filter(m => m.role === "student").map(m => m.id),
          contextualPatientMessageIds: messages.filter(m => m.role === "patient").map(m => m.id),
          evidenceExcerpts: [messages.at(-1).content], rationale: "Synthetic overclaim",
        }));
        return { text: JSON.stringify({ results }) };
      },
    });
    for (const id of expected) assert(!evaluation.requestedCriterionIds.includes(id));
    const evaluations = finalizeMissingSupportedCriteria({ caseId, evaluations: evaluation.mergedEvaluations, evaluatedAt: new Date().toISOString() });
    for (const id of expected) assert.equal(evaluations.find(e => e.criterionId === id)?.status, "met", id);
    for (const id of withheld) assert.equal(evaluations.find(e => e.criterionId === id)?.status, "not-met", id);
    scores.push(scoreFacultyRubricEvaluations({ caseId, evaluations }).criteria.map(c => [c.criterionId, c.earnedPoints, c.penaltyPoints]));
  }
  assert.deepEqual(scores[0], scores[1]);
}
console.log(count, "direct evidence checks across", ids.size, "rubric items and four paired scoring scenarios passed.");

// The three reviewed interpretations must survive final scoring. Exercise
// both the positive and the corresponding withheld point with no model help.
const reviewedExamples = [
  ["case-01", "I'm concerned about Ludwig's angina.", { "C1-CI-003": 1 }],
  ["case-01", "I am not concerned about Ludwig's angina.", { "C1-CI-003": 0 }],
  ["case-02", "This looks like cellulitis from a tooth infection with systemic symptoms.",
    { "C2-CF-005": 1, "C2-CI-002": 0 }],
  ["case-02", complete, { "C2-CF-005": 1, "C2-CI-002": 1 }],
  ["case-04", "Let's arrange urgent dental care at a sliding-scale clinic to discuss a root canal or extraction. What would you prefer?",
    { "C4-MP-001": 1, "C4-MP-003": 0 }],
  ["case-04", "Please see a dentist today. I recommend a root canal.",
    { "C4-MP-001": 1, "C4-MP-003": 1 }],
];
for (const [caseId, text, expected] of reviewedExamples) {
  const messages = transcript(["What brings you in?", "My tooth hurts.", text]);
  const result = await evaluateSemanticFacultyCriteria({
    input: input(caseId, messages),
    generateText: async () => ({ text: JSON.stringify({ results: [] }) }),
  });
  const evaluations = finalizeMissingSupportedCriteria({
    caseId, evaluations: result.mergedEvaluations, evaluatedAt: new Date().toISOString(),
  });
  const score = scoreFacultyRubricEvaluations({ caseId, evaluations });
  for (const [id, points] of Object.entries(expected)) {
    const item = score.criteria.find(c => c.criterionId === id);
    assert.equal(item?.earnedPoints, points, id + " " + text);
    assert.equal(item.status, points ? "met" : "not-met", id);
    const evidence = evaluations.find(e => e.criterionId === id).evidence;
    assert.deepEqual(evidence.map(e => e.messageId), points ? ["id-2"] : [], id);
  }
}
console.log("All six reviewed grading examples passed with the expected points and citations.");
