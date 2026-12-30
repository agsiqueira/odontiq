// No live accounts or provider. Exercise the wire format through the real grading path.
import assert from "node:assert/strict";
import path from "node:path";
import { createJiti } from "jiti";
const load = createJiti(import.meta.url, {
  alias: { "@": path.resolve("src"), "server-only": path.resolve("node_modules/server-only/empty.js") },
});
const root = "../src/lib/facultyRubric/evaluation/";
const { evaluateSemanticFacultyCriteria } = load(root + "semantic.ts");
const { buildFacultyRetryPrompt } = load(root + "semanticPrompt.ts");

const messages = [
  { role: "system", id: "hidden-1", content: "system-only" },
  { role: "student", id: "student-original-1", content: "Do cold drinks hurt?" },
  { role: "patient", id: "patient-original-1", content: "Cold drinks hurt a lot." },
  { role: "mentor", id: "hidden-2", content: "mentor-only" },
  { role: "student", id: "student-original-2", content: "What happened next?" },
  { role: "patient", id: "patient-original-2", content: "I called my dentist." },
];
const eligible = messages.filter(m => m.role === "student" || m.role === "patient");
const exam = { id: "event-1", type: "examination_viewed", metadata: { examinationId: "image-1" } };
const input = {
  caseId: "case-05", messages, coveredChecklistItems: [],
  events: [
    exam,
    { id: "event-2", type: "student_message_sent", metadata: { text: eligible[0].content, messageId: eligible[0].id } },
    { id: "event-3", type: "patient_response_generated", metadata: { text: eligible[1].content, messageId: eligible[1].id } },
  ],
};
const snapshot = JSON.stringify(input);
const target = "C5-IG-003";
const targetTitle = load("../src/lib/facultyRubric/caseRubrics.ts").facultyRubrics
  .flatMap(r => r.criteria).find(c => c.id === target).title;
const empty = '{"results":[]}';
const fail = '{"results":[';
const claim = (q, p) => ({
  criterionId: target, status: "met", confidence: 0.96,
  learnerEvidenceMessageIds: [q.id], contextualPatientMessageIds: [p.id],
  evidenceExcerpts: [q.content], rationale: "A cold trigger was investigated.",
});
function checkRecovered(result) {
  const found = result.mergedEvaluations.filter(e => e.criterionId === target);
  assert.equal(found.length, 1);
  assert.equal(found[0].status, "met");
  assert.deepEqual(found[0].evidence.map(e => [e.messageId, e.excerpt]), eligible.slice(0, 2).map(m => [m.id, m.content]));
}
async function exercise(respond, batchSize = 4) {
  const calls = [];
  const result = await evaluateSemanticFacultyCriteria({
    input, batchSize,
    generateText: async request => {
      assert.equal(request.temperature, 0);
      const wire = request.messages[0].content;
      const prompt = JSON.parse(wire);
      const ids = prompt.requestedCriteria.map(c => c.id);
      if (!ids.includes(target)) return { text: empty };
      calls.push(prompt);
      if (prompt.transcript) {
        assert(wire.length < JSON.stringify(calls[0]).length);
        assert.deepEqual(prompt.transcript.map(m => [m.role, m.content]), eligible.map(m => [m.role, m.content]));
        assert.equal(new Set(prompt.transcript.map(m => m.id)).size, eligible.length);
        assert.deepEqual(prompt.encounterEvents, [exam]);
        assert(!prompt.learnerMessages && !prompt.learnerPatientExchanges && !prompt.contextualPatientMessages);
        for (const m of messages) assert(!wire.includes(m.id));
        for (const m of eligible) assert.equal(wire.split(m.content).length, 2);
        assert(!wire.includes("mentor-only") && !wire.includes("system-only"));
        for (const c of prompt.requestedCriteria) assert.deepEqual(c, calls[0].requestedCriteria.find(x => x.id === c.id));
      } else {
        assert.equal(prompt.learnerMessages[0].id, eligible[0].id);
        assert.equal(prompt.contextualPatientMessages[0].id, eligible[1].id);
        assert.equal(prompt.learnerPatientExchanges.length, 2);
      }
      return { text: respond(prompt, calls.length, request.systemPrompt) };
    },
  });
  assert.equal(JSON.stringify(input), snapshot);
  return { calls, result };
}
const first = await exercise(() => JSON.stringify({ results: [claim(...eligible)] }));
assert.equal(first.calls.length, 1);
checkRecovered(first.result);
for (const broken of [1, 2]) {
  const { calls, result } = await exercise((prompt, n) =>
    n <= broken ? fail : JSON.stringify({ results: [claim(...prompt.transcript)] }));
  assert.equal(calls.length, broken + 1);
  assert.equal(calls.filter(c => c.transcript).length, broken);
  if (broken === 2) assert(calls[2].requestedCriteria.length < calls[1].requestedCriteria.length);
  checkRecovered(result);
}
// A malformed provider item must trigger a schema-specific correction
// without copying generated field values or arbitrary keys into the prompt.
for (const key of ["criterionId", "status", "rationale", "confidence", "learnerEvidenceMessageIds", "contextualPatientMessageIds", "evidenceExcerpts"]) {
  const { result, calls } = await exercise((prompt, n, system) => {
    if (n === 1) return JSON.stringify({ results: [{ ...claim(...eligible), [key]: null, untrusted: "private-marker" }] });
    assert(system.includes("invalid or missing field was " + key + "."));
    assert(!system.includes("private-marker") && !JSON.stringify(prompt).includes("private-marker"));
    return JSON.stringify({ results: [claim(...prompt.transcript)] });
  });
  assert.equal(calls.length, 2);
  checkRecovered(result);
}
const network = await exercise((prompt, n) => {
  if (n === 1) throw new Error("transient failure");
  assert(!prompt.transcript);
  return empty;
});
assert.equal(network.calls.length, 2);
const validEmpty = await exercise((_, n) => n === 1 ? fail : empty);
assert(!validEmpty.result.semanticEvaluations.some(e => e.criterionId === target));

// An invalid reference must not silently turn a correction into an empty result.
for (const mutate of [
  r => { r.learnerEvidenceMessageIds = ["unknown"]; },
  r => { r.learnerEvidenceMessageIds = [eligible[0].id]; },
  r => { r.learnerEvidenceMessageIds = r.contextualPatientMessageIds; },
  r => { r.contextualPatientMessageIds = r.learnerEvidenceMessageIds; },
  r => { r.evidenceExcerpts = ["mentor-only"]; },
  r => { r.criterionId = "C5-IG-001"; },
]) {
  let count = 0;
  await assert.rejects(exercise((prompt, n) => {
    count++;
    if (n === 1) return fail;
    const finding = claim(...prompt.transcript);
    mutate(finding);
    return JSON.stringify({ results: [finding] });
  }, 1), /semantic_batch_\d+_invalid_top_level_response/);
  assert.equal(count, 2);
}
const mixed = { ...input, messages: [{ ...eligible[0], id: "m1" }, { ...eligible[1], id: "m0" }] };
const compact = buildFacultyRetryPrompt(mixed, []);
assert(compact.transcript.every(m => !["m0", "m1"].includes(m.id)));
const restored = compact.restore(claim(...compact.transcript));
assert.deepEqual(restored.learnerEvidenceMessageIds, ["m1"]);
assert.deepEqual(restored.contextualPatientMessageIds, ["m0"]);
assert.throws(() => buildFacultyRetryPrompt({ ...input, messages: [eligible[0], eligible[0]] }, []), /Ambiguous/);
console.log("Compact retries, split recovery, evidence restoration, invalid references and unchanged first requests passed.");

// A full-length first attempt uses one transcript. Test the exact failure
// sequence from staging, including a correction with a nonexistent message.
const long = {
  ...input,
  messages: [...messages, ...Array.from({ length: 26 }, (_, i) => ({
    id: "original-private-" + i, role: i % 2 ? "patient" : "student", content: "Exchange text " + i + ".",
  }))],
};
const collision = buildFacultyRetryPrompt({
  ...input, messages: [{ ...eligible[0], id: "P1" }, { ...eligible[1], id: "S1" }],
}, []);
assert.deepEqual(collision.transcript.map(m => m.id), ["S2", "P2"]);
for (const wrong of [false, true]) {
  const requests = [];
  const result = await evaluateSemanticFacultyCriteria({
    input: long,
    generateText: async request => {
      const wire = request.messages[0].content;
      const p = JSON.parse(wire);
      const ids = p.requestedCriteria.map(c => c.id);
      assert.equal(p.transcript.length, 30);
      assert(!p.learnerMessages && !p.learnerPatientExchanges && !p.contextualPatientMessages);
      assert(!wire.includes("original-private-") && !wire.includes("system-only") && !wire.includes("mentor-only"));
      assert.deepEqual(p.encounterEvents, [exam]);
      for (const [i, m] of p.transcript.entries()) {
        assert.equal(m.id, (i % 2 ? "P" : "S") + (1 + Math.floor(i / 2)));
        assert.equal(wire.split(m.content).length, 2);
      }
      const alias = p.requestedCriteria.find(c => c.title === targetTitle)?.id;
      if (!alias) return { text: empty };
      assert.deepEqual(ids, ["A","B","C","D"].slice(0,ids.length));
      requests.push(ids);
      if (wrong && requests.length === 1) return { text: fail };
      const item = {
        criterionId: alias, status: "met", confidence: 0.98, citations: ["S1", "P1"],
        rationale: "The learner asked about cold sensitivity.",
      };
      if (wrong && requests.length === 2) item.citations = ["S999"];
      if (wrong && requests.length === 3) {
        assert(request.systemPrompt.includes("only S IDs for students"));
        assert(request.systemPrompt.includes("Allowed citations: S1, P1, S2, P2"));
        assert(!request.systemPrompt.includes("S999"));
        assert(ids.length < requests[0].length);
      }
      return { text: JSON.stringify({ results: [item] }) };
    },
  });
  checkRecovered(result);
  assert.equal(requests.length, wrong ? 3 : 1);
}
console.log("Long transcript references, invalid speaker correction and split recovery passed.");

const { parseAndValidateAiFacultyEvaluationResponse: parse } = load(root + "semanticSchema.ts");
const { transcript } = buildFacultyRetryPrompt(long, []);
function verifyItem(fields, compact = true) {
  return parse({
    compact, requestedCriterionIds: [target], messages: transcript,
    text: JSON.stringify({ results: [{
      criterionId: target, status: "met", confidence: 0.91, rationale: "Simulated",
      citations: ["P1", "S2", "S1", "S1"], ...fields,
    }] }),
  });
}
const converted = verifyItem({});
assert.equal(converted.issues.length, 0);
assert.deepEqual(converted.results[0].learnerEvidenceMessageIds, ["S2", "S1"]);
assert.deepEqual(converted.results[0].contextualPatientMessageIds, ["P1"]);
assert.deepEqual(converted.results[0].evidenceExcerpts, []);
assert.equal(verifyItem({}, false).results.length, 0);
for (const fields of [
  { citations: ["S1", "missing"] }, { citations: ["hidden-1"] }, { citations: ["student-original-1"] },
  { citations: [1] }, { citations: null }, { citations: "S1" }, { confidence: "0.98" },
  { learnerEvidenceMessageIds: ["S1"] }, { evidenceExcerpts: ["other"] }, { criterionId: "other" },
]) {
  const parsed = verifyItem(fields);
  assert.equal(parsed.results.length, 0);
  assert(parsed.issues.length > 0);
}
for (const [status, citations] of [["met", ["P1"]], ["met", []], ["not-met", ["S2"]]]) {
  const result = await evaluateSemanticFacultyCriteria({
    input: long,
    generateText: async request => {
      const prompt = JSON.parse(request.messages[0].content);
      const alias = prompt.requestedCriteria.find(c => c.title === targetTitle)?.id;
      const results = alias ? [{
        criterionId: alias, status, confidence: 0.9, citations, rationale: "Unrelated evidence.",
      }] : [];
      return { text: JSON.stringify({ results }) };
    },
  });
  const item = result.mergedEvaluations.find(e => e.criterionId === target);
  if (status === "not-met") {
    assert.equal(item.status, "not-met");
    assert.deepEqual(item.evidence, []);
  } else {
    assert(!item || item.status !== "met");
  }
}
console.log("Compact citations resolve to original speakers and reject invented evidence.");
const entry = {criterionId: target, status:"met", confidence:0.95, citations:["S1"], rationale:"Direct learner question"};
const list = (results, compact = true) => parse({
  text: JSON.stringify(results), requestedCriterionIds: [target], messages: transcript, compact,
});
assert.equal(list([entry], false).success, false);
assert.equal(list([]).success, false);
assert.deepEqual(list([entry]), list({ results: [entry] }));
for (const invalid of [
  { ...entry, criterionId: "x" }, { ...entry, citations: ["S16"] },
  { ...entry, confidence: null }, { ...entry, status: "bad" }, entry,
]) assert(list([entry, invalid]).issues.length > 0);
console.log("Array and wrapped results agree. Invalid or duplicate entries still fail validation.");

// Model uncertainty is meaningful for partial learner evidence. Keep it for
// review, while testing direct questions and unsupported references separately.
const { facultyRubrics } = load("../src/lib/facultyRubric/caseRubrics.ts");
const { finalizeMissingSupportedCriteria } = load(root + "finalization.ts");
async function checkUncertainty(id, text, expected, citations = ["S1"], status = "uncertain") {
  const rubric = facultyRubrics.find(r => r.criteria.some(c => c.id === id));
  const criterion = rubric.criteria.find(c => c.id === id);
  const opening = Array.isArray(text) ? text : [text, "I have a fever."];
  const conversation = Array.from({ length: 16 }, (_, i) => ({
    id: "turn-" + i, role: i % 2 ? "patient" : "student",
    content: opening[i] ?? (i % 2 ? "No." : "Anything else?"),
  }));
  let requested = 0;
  const result = await evaluateSemanticFacultyCriteria({
    input: { caseId: rubric.caseId, events: [], messages: conversation, coveredChecklistItems: [] },
    generateText: async request => {
      const prompt = JSON.parse(request.messages[0].content);
      const match = prompt.requestedCriteria.find(c => c.title === criterion.title);
      if (!match) return { text: empty };
      requested++;
      return { text: JSON.stringify({ results: [{
        criterionId: match.id, status, citations, confidence: 0.7, rationale: "Evidence test.",
      }] }) };
    },
  });
  assert.equal(requested, 1);
  const item = finalizeMissingSupportedCriteria({
    caseId: rubric.caseId, evaluations: result.mergedEvaluations, evaluatedAt: new Date().toISOString(),
  }).find(e => e.criterionId === id);
  assert.equal(item.status, expected, id + " " + text);
  if (expected === "met") {
    assert.equal(item.evaluationMethod, "deterministic");
    assert.deepEqual(item.evidence.map(e => e.messageId), ["turn-0"]);
  } else if (expected === "not-met" && status === "uncertain") assert.deepEqual(item.evidence, []);
}
for (const q of ["Have you had fevers recently?", "Any swelling or fever?", "Have you felt feverish?"]) {
  await checkUncertainty("C4-IG-001", q, "met");
}
await checkUncertainty("C4-IG-001", "Have you noticed fever or chills?", "met", ["S2"]);
await checkUncertainty("C4-IG-001", "How can I help?", "not-met", ["P1"]);
await checkUncertainty("C4-IG-001", "Return if you get a fever. Any questions?", "not-met");
await checkUncertainty("C4-IG-001", "Does your child have fever?", "uncertain");
await checkUncertainty("C4-IG-001", "Any medications for fever?", "uncertain");
await checkUncertainty("C4-IG-001", "Any fever?", "not-met", ["S1"], "not-met");
for (const [id, unrelated, partial] of [
  ["C2-EX-005", "We should do blood tests.", "Your white blood cell count looks high."],
  ["C2-EX-006", "We should order a lactate test.", "The lactate is normal."],
  ["C2-MP-002", "I recommend blood tests.", "I recommend a CBC."],
  ["C1-MP-005", "We should call anesthesia.", "We might need a CT."],
  ["C3-EX-005", "You may have an infection.", "The cold test was inconclusive."],
]) {
  await checkUncertainty(id, unrelated, "not-met");
  await checkUncertainty(id, partial, "uncertain");
}
await checkUncertainty("C4-PC-001", "I'd like to help.", "not-met", []);
console.log("Uncertainty checks passed for direct questions, unsupported references and partial evidence.");

// Credit recognition of a named diagnosis only in the learner's own
// conclusion. Evidence for adjacent management and scan criteria is separate.
for (const line of [
  "I'm concerned about Ludwig's angina.",
  "You need urgent care. I am concerned about Ludwig’s angina. Do you have questions?",
  "My working diagnosis is Ludwigs angina.",
]) await checkUncertainty("C1-CI-003", line, "met");
for (const line of [
  "I am not concerned about Ludwig's angina.",
  "Do you have a history of Ludwig's angina?",
  "Someone suggested Ludwig's angina.",
  "My working diagnosis is Ludwig's angina or a different infection.",
  "I'm concerned about Ludwig's angina. I've ruled out Ludwig's angina.",
  "I'm concerned about a risk of Ludwig's angina.",
  "I'm concerned about Ludwig's angina. I take that back.",
]) await checkUncertainty("C1-CI-003", line, "uncertain");
await checkUncertainty("C1-CI-003", "What did you hear?", "not-met", ["P1"]);
await checkUncertainty("C1-MP-011", "After stabilization we'll look for the source.", "not-met");
await checkUncertainty("C1-MP-011", "We might need to extract the tooth.", "uncertain");
await checkUncertainty("C2-EX-007", "The CT shows no deep space involvement.", "not-met");
await checkUncertainty("C2-EX-007", "The scan may show cellulitis.", "uncertain");
console.log("Diagnosis, source control and imaging evidence checks passed.");

// Partial imaging or history evidence may warrant review. Combining
// unrelated statements must not create an uncertainty flag.
await checkUncertainty("C2-EX-007", "You have facial cellulitis.", "not-met");
await checkUncertainty("C2-EX-007", [
  "This looks like cellulitis from a tooth infection.", "What did you find?",
  "The scan shows no deep space involvement.",
], "not-met", ["S1", "S2"]);
await checkUncertainty("C2-EX-007", "The CT report is back. It suggests an abscess.", "uncertain");
await checkUncertainty("C2-EX-007", "Imaging suggests a fluid collection.", "uncertain");
await checkUncertainty("C3-IG-004", "I would like to drain the abscess. Is that okay?", "not-met");
await checkUncertainty("C3-IG-004", "How long has the pain been present?", "not-met");
await checkUncertainty("C3-IG-004", "What happens when the cold water is gone?", "uncertain");
await checkUncertainty("C3-IG-004", [
  "Does ice water hurt?", "Yes, it does.", "Does it last long?",
], "uncertain", ["S2"]);
console.log("CT and lingering cold pain uncertainty checks passed.");
