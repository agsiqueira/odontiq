// Offline integration tests. Every evaluation receives an injected text generator.
import assert from "node:assert/strict";
import path from "node:path";
import { createJiti } from "jiti";

const load = createJiti(import.meta.url, {
  alias: { "@": path.resolve("src"), "server-only": path.resolve("node_modules/server-only/empty.js") },
});
const { evaluateSemanticFacultyCriteria } = load("../src/lib/facultyRubric/evaluation/semantic.ts");
const { facultyRubrics } = load("../src/lib/facultyRubric/caseRubrics.ts");
const { validateExplicitLearnerEvidence } = load("../src/lib/facultyRubric/evaluation/semanticEvidenceRules.ts");
const criteria = new Map(facultyRubrics.flatMap(r => r.criteria.map(c => [c.id, c])));
const messages = texts => texts.map((content, i) => ({
  id: "m" + i, content, role: i % 2 ? "patient" : "student",
}));
function claim(criterionId, ids, history) {
  return {
    criterionId, status: "met", confidence: 0.95,
    learnerEvidenceMessageIds: ids.filter(i => i % 2 === 0).map(i => history[i].id),
    contextualPatientMessageIds: ids.filter(i => i % 2).map(i => history[i].id),
    evidenceExcerpts: ids.map(i => history[i].content),
    rationale: "Simulated finding",
  };
}
function evidence(id, texts, expected) {
  const history = messages(texts);
  const result = claim(id, history.map((_, i) => i), history);
  assert.equal(validateExplicitLearnerEvidence({
    criterion: criteria.get(id), result, messages: history,
  }).valid, expected, id + " " + texts.join(" / "));
}

for (const id of ["C3-IG-010", "C4-IG-012", "C5-IG-012"]) {
  evidence(id, ["What medications do you take?", "Penicillin gives me hives."], false);
  evidence(id, ["Any allergies?", "Only pollen."], false);
  evidence(id, ["Any allergies?", "I take medication for my allergies."], false);
  evidence(id, ["Any allergies?", "I'm allergic to pollen. I take aspirin."], false);
  evidence(id, ["Any drug allergies?", "No."], true);
  evidence(id, ["Are you allergic to any medicine?", "I'm not sure."], false);
  evidence(id, ["Any allergies?", "I get hives from penicillin."], true);
}
const diagnosis = "The findings suggest pulp necrosis. I see no abscess or systemic infection.";
for (const id of ["C4-PC-002", "C4-PC-003", "C4-PC-004"]) evidence(id, [diagnosis], false);
evidence("C4-PC-002", ["The nerve block will wear off in a few hours."], true);
evidence("C4-PC-002", ["Drainage provides temporary relief."], false);
evidence("C4-PC-002", ["The dental block does not provide temporary pain relief."], false);
evidence("C5-PC-003", ["There is no spreading infection, so antibiotics are not indicated."], true);
evidence("C5-PC-003", ["I see no infection. Antibiotics won't fix this."], true);
evidence("C4-PC-003", ["Antibiotics are not indicated."], false);
evidence("C4-PC-003", ["You need antibiotics because there is no infection."], false);
evidence("C4-PC-004", ["Return immediately for fever or swelling."], false);
evidence("C4-PC-004", ["If the infection spreads, we may need antibiotics."], true);
evidence("C4-PC-004", ["Antibiotics are not needed even if you have a fever."], false);
evidence("C4-PD-001", ["Let's arrange urgent dental care for a root canal or extraction."], false);
evidence("C4-PD-001", ["I won't give you a mandibular block."], false);
evidence("C4-PD-001", ["I can offer an upper jaw nerve block."], false);
evidence("C4-PD-001", ["I can offer a local anesthetic. Would that be okay?"], true);
evidence("C3-PC-001", ["Would you like me to numb the area?"], true);
evidence("C2-PC-003", ["There is an infection in the tooth."], false);
evidence("C2-PC-003", ["Antibiotics alone won't fix the underlying cause."], true);
// A laboratory finding must come from the learner's own statement.
for (const text of [
  "This is a tooth infection with systemic symptoms.",
  "This is a tooth infection and systemic symptoms.",
  "Your WBC is 14.8.",
  "Neutrophils are elevated.",
  "The WBC is 11.8 with neutrophilia.",
  "Could this be neutrophilic leukocytosis?",
  "I will check for neutrophilic leukocytosis.",
  "The labs show no neutrophilic leukocytosis.",
  "I see a WBC of 14.8 without neutrophilia.",
]) evidence("C2-EX-005", [text], false);
evidence("C2-EX-005", ["What did they tell you?", "I have neutrophilic leukocytosis."], false);
for (const text of [
  "The WBC is 14.8 with neutrophilia.",
  "Your white blood cell count is 14,800. Neutrophils are elevated.",
  "The labs show neutrophilic leukocytosis.",
  "WBC 14.8 ×10⁹/L, neutrophil predominant.",
]) evidence("C2-EX-005", [text], true);
evidence("C2-EX-007", ["This looks like cellulitis from a tooth infection."], false);
evidence("C2-EX-007", ["The CT shows cellulitis without an abscess."], false);
evidence("C2-EX-007", ["The CT shows a periapical abscess with surrounding cellulitis."], true);
const access = ["Can you afford dental care?", "I can't afford to pay."];
const goal = ["Would you like to keep the tooth?", "Yes, I want to save my tooth."];
evidence("C4-IG-011", access, false);
evidence("C4-IG-011", [...access, ...goal], true);
evidence("C4-IG-011", [...access, "What would you prefer?", "I want to save money."], false);
evidence("C4-IG-011", [...access, "What would you prefer?", "I don't want to keep the tooth."], false);
evidence("C5-IG-011", [...access, ...goal], false);
evidence("C5-IG-011", [...access, ...goal, "Do you smoke?", "Half a pack a day."], true);

const history = messages([
  "Do you have any allergies?", "Penicillin gives me hives.",
  "What medications are you taking?", "Ibuprofen.",
  diagnosis, "Okay.",
  "Let's arrange urgent dental care at a sliding scale clinic to discuss a root canal or extraction.",
]);
const proposed = [
  claim("C4-IG-012", [2, 3], history), claim("C4-PD-001", [6], history),
  ...["C4-PC-002", "C4-PC-003", "C4-PC-004"].map(id => claim(id, [4], history)),
];
const empty = '{"results":[]}';
const run = (generate, size = 4, transcript = history, caseId = "case-04") =>
  evaluateSemanticFacultyCriteria({
    input: { caseId, messages: transcript, events: [], coveredChecklistItems: [] },
    batchSize: size,
    generateText: async request => {
      const prompt = JSON.parse(request.messages[0].content);
      assert.equal(prompt.caseId, caseId);
      return { text: generate(prompt.requestedCriteria.map(c => c.id), prompt.transcript) };
    },
  });
const evaluated = await run(ids => JSON.stringify({
  results: proposed.filter(q => ids.includes(q.criterionId)),
}));
assert.equal(evaluated.rejected.filter(r => r.code === "unsupported-targeted-evidence").length, 5);
assert.equal(evaluated.semanticEvaluations.length, 0);
const allergy = evaluated.mergedEvaluations.find(e => e.criterionId === "C4-IG-012");
assert.equal(allergy.status, "met");
assert.deepEqual(allergy.evidence.map(e => e.messageId), ["m0", "m1"]);

// Distinguish a valid empty result from a broken response. A recovered batch
// must keep earlier and later findings and constrain each half to its own IDs.
const fixture = messages(["Any fever or chills?", "No.", "Does cold bother it?", "Yes."]);
const normal = [];
await run(ids => { normal.push(ids); return empty; }, 4, fixture, "case-05");
const broken = normal[2];
const halves = [broken.slice(0, 2), broken.slice(2)];
const token = "semantic_batch_3_invalid_top_level_response";
const observed = [];
const simulate = generate => run((ids, wire) => {
  observed.push(ids);
  return generate(ids, observed.length, wire);
}, 4, fixture, "case-05");
const finding = (ids, wire = fixture) => JSON.stringify({
  results: ids.map(id => ({ ...claim(id, [0], wire), status: "uncertain" })),
});
for (const bad of ["", "[]", '{"results":{}}', '{"results":[', '{"results":[{}]}']) {
  observed.length = 0;
  const result = await simulate((ids, n, wire) => n === 3 || n === 4 ? bad : finding(ids, wire));
  assert.deepEqual(observed, [...normal.slice(0, 3), broken, ...halves, ...normal.slice(3)]);
  assert.deepEqual(result.semanticEvaluations.map(e => e.criterionId), normal.flat());
}
observed.length = 0;
await simulate((_, n) => n === 3 ? "broken" : empty);
assert.deepEqual(observed, [...normal.slice(0, 3), ...normal.slice(2)]);
observed.length = 0;
await assert.rejects(simulate((_, n) => [3, 4, 6].includes(n) ? "broken" : empty), { message: token });
assert.equal(observed.length, 6);
observed.length = 0;
await assert.rejects(simulate((_, n) => n < 3 ? empty : n === 5 ? finding(halves[1]) : "broken"),
  { message: token });
assert.equal(observed.length, 5);
observed.length = 0;
await assert.rejects(simulate((_, n) => [3, 4, 7, 8].includes(n) ? "broken" : empty),
  { message: "semantic_batch_4_invalid_top_level_response" });
assert.equal(observed.length, 8);
observed.length = 0;
await assert.rejects(simulate((_, n) => {
  if (n >= 3) throw Object.assign(new Error("private test fixture"), { category: "timeout" });
  return empty;
}), { message: "semantic_batch_3_request_failed_timeout" });
assert.equal(observed.length, 4);
let count = 0;
await assert.rejects(run(() => { count++; return "broken"; }, 1),
  { message: "semantic_batch_1_invalid_top_level_response" });
assert.equal(count, 2);
console.log("Specific evidence, allergy citations and bounded grading recovery passed.");
