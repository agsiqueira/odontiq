// Offline. Keep the clinical case fixed while varying the student's behavior.
import assert from "node:assert/strict";
import path from "node:path";
import { createJiti } from "jiti";
const load = createJiti(import.meta.url, {
  alias: { "@": path.resolve("src"), "server-only": path.resolve("node_modules/server-only/empty.js") },
});
const root = "../src/lib/facultyRubric/evaluation/";
const { historyEvidence } = load(root + "historyEvidence.ts");
const { evaluateSemanticFacultyCriteria } = load(root + "semantic.ts");
const bite = "C3-IG-005", cold = "C3-IG-003", constant = "C4-CF-003", combined = "C4-IG-008";
const messagesOf = texts => texts.map((content, i) => ({
  role: i % 2 ? "patient" : "student", id: "original-" + i, content,
}));
let count = 0;
function check(id, texts, indices = []) {
  const messages = messagesOf(texts);
  const result = historyEvidence(id, messages);
  assert.deepEqual(result.evidence.map(m => m.id), indices.map(i => messages[i].id), id + " " + texts.join(" / "));
  count++;
}
for (const q of [
  "What happens when you bite down?", "How severe is it and how does it feel to chew?",
  "Does tapping on the tooth hurt?", "Does it get worse when your teeth come together?",
  "Does it hurt when the tooth is touched?", "Is there pain when your teeth are pressed?",
  "What about pressure on that tooth?", "Do you have pain with chewing or drinking cold water?",
]) check(bite, [q, "No."], [0]);
for (const q of [
  "Is your tooth sensitive to cold?", "Do icy drinks make it worse?", "What happens with cold water?",
  "Does it hurt with ice cream?", "What about cold drinks?", "Any temperature sensitivity?",
]) check(cold, [q, "No."], [0]);
for (const id of [cold, bite]) {
  for (const q of [
    "What brings you in?", "How long has it hurt? Is it constant or throbbing?",
    "Do you have a cold sore?", "Would you like me to tap on that tooth?", "Have you had a cold?",
    "Does your child have pain with cold or biting?", "Avoid cold drinks and chewing for now.",
    "Does it hurt when your cheek is touched?", "Does it hurt when your gum is pressed?",
    "Does the ice pack help the pain?", "Does it hurt when you bite your cheek?",
  ]) check(id, [q, "Biting hurts and I'm sensitive to cold."]);
}
const course = ["Is the pain constant now?", "Yes."];
const scale = ["How would you rate your pain out of ten?", "Seven."];
check(constant, course, [0, 1]);
check(combined, course);
check(combined, scale);
check(combined, [...course, ...scale], [0, 1, 2, 3]);
check(combined, [...scale, "Any other symptoms?", "Nothing.", ...course], [0, 1, 4, 5]);
check(combined, ["Is it continuous and how bad is it?", "It's constant, about 7/10."], [0, 1]);
check(combined, ["Is it always there?", "All the time.", "How strong is the pain?", "Seven out of ten."], [0, 1, 2, 3]);
for (const id of [constant, combined]) {
  for (const answer of ["No, it comes and goes.", "It's not constant.", "It used to be constant.",
    "Maybe it's constant.", "It only hurts when I bite down.", "No longer continuous."])
    check(id, [course[0], answer, ...scale]);
  check(id, ["How long has it been back?", "It's constant, 7/10."]);
  check(id, ["Did it stop and come back?", "It stopped and returned.", "What else?", "It's constant, 7/10."]);
  check(id, ["Is it constant or intermittent?", "Yes."]);
  check(id, ["Is the swelling constant?", "Yes."]);
  check(id, [course[0]]);
}
for (const answer of ["8/10.", "It was 7/10 yesterday.", "It isn't 7/10.", "Maybe a seven.", "7/10 before, 4/10 now."])
  check(combined, [...course, scale[0], answer]);
check(combined, [...course, "What else?", "Seven out of ten."]);
check(combined, ["How bad is it?", "Constant and 7/10."]);
check(combined, [...course, ...scale, "Is it constant?", "No, it comes and goes."]);
check(combined, [...course, ...scale, "How severe is it?", "It's now 8/10."]);

// An over-generous response or an omitted result must produce the same decisions.
for (const [caseId, targets, texts, expected] of [
  ["case-03", [bite, cold], ["What happens when you bite down?", "It hurts.", "How long has it hurt?", "Cold drinks hurt."], [bite]],
  ["case-04", [constant, combined], [...course, "Any other concerns?", "My pain is 7/10."], [constant]],
]) {
  const messages = messagesOf(texts);
  for (const propose of [false, true]) {
    const result = await evaluateSemanticFacultyCriteria({
      input: { caseId, messages, events: [], coveredChecklistItems: [] },
      generateText: async request => {
        const wire = JSON.parse(request.messages[0].content);
        const results = wire.requestedCriteria.filter(c => propose && targets.includes(c.id)).map(c => ({
          criterionId: c.id, status: "met", confidence: 0.99, evidenceExcerpts: [],
          learnerEvidenceMessageIds: messages.filter(m => m.role === "student").map(m => m.id),
          contextualPatientMessageIds: messages.filter(m => m.role === "patient").map(m => m.id),
          rationale: "Overclaim",
        }));
        return { text: JSON.stringify({ results }) };
      },
    });
    assert.deepEqual(result.mergedEvaluations.filter(e => targets.includes(e.criterionId) && e.status === "met").map(e => e.criterionId), expected);
    if (propose) assert(result.rejected.some(e => e.code === "unsupported-targeted-evidence"));
  }
}
console.log(count, "pain question checks and four grading simulations passed.");
