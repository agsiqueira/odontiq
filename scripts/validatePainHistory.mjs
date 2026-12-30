// Exercise the grading path with synthetic exchanges and an injected evaluator.
// No accounts, stored encounters, network requests or API credentials are used.
import assert from "node:assert/strict";
import path from "node:path";
import { createJiti } from "jiti";

const load = createJiti(import.meta.url, {
  alias: { "@": path.resolve("src"), "server-only": path.resolve("node_modules/server-only/empty.js") },
});
const lib = "../src/lib/facultyRubric/";
const { evaluateSemanticFacultyCriteria } = load(lib + "evaluation/semantic.ts");
const { evaluateDeterministicFacultyCriteria } = load(lib + "evaluation/deterministic.ts");
const { validateExplicitLearnerEvidence } = load(lib + "evaluation/semanticEvidenceRules.ts");
const { validateFacultyCriterionEvaluations } = load(lib + "evaluation/validation.ts");
const { finalizeMissingSupportedCriteria, normalizeBidirectionalEvaluations } = load(lib + "evaluation/finalization.ts");
const { buildFacultyReport } = load(lib + "report/builder.ts");
const { scoreFacultyRubricEvaluations } = load(lib + "scoring.ts");
const { facultyRubrics } = load(lib + "caseRubrics.ts");
const caseId = "case-05";
const rubric = facultyRubrics.find(item => item.caseId === caseId);
const quality = "C5-CF-003", sleep = "C5-CF-005";
const targets = [quality, sleep];
const question = (content, id = "q") => ({ id, content, role: "student" });
const reply = (content, id = "p") => ({ id, content, role: "patient" });
const input = messages => ({
  caseId, messages, events: [], coveredChecklistItems: ["pain-character", "clinical-1", "nocturnal-pain"],
});
const positives = [
  [quality, "Is it a sharp or throbbing pain? How bad is it from 0 to 10?", "It's more of a deep, throbbing pain. I'd say an 8."],
  [quality, "How would you describe the pain?", "A deep, throbbing pain."],
  [quality, "What does the toothache feel like?", "Like a heartbeat in my tooth."],
  [quality, "What kind of pain is it?", "A pounding ache."],
  [quality, "Does the tooth throb?", "Yes, it does."],
  [quality, "Tell me what it feels like", "It pulses."],
  [quality, "How would you characterize this toothache?", "It pulsates."],
  [quality, "Sharp, dull or pulsing?", "Not sharp, it's throbbing."],
  [quality, "Is it throbbing?", "Yes."],
  [sleep, "Does it come on by itself or wake you up at night?", "It's been waking me up at night, really interrupting my sleep."],
  [sleep, "How has this affected your sleep?", "It keeps me awake."],
  [sleep, "Has your sleep been disturbed?", "I can barely sleep."],
  [sleep, "Has it been waking you at night?", "It wakes me up."],
  [sleep, "Does the tooth keep you up?", "Yes."],
  [sleep, "Can you sleep through the night?", "No, I can’t sleep."],
  [sleep, "Any trouble sleeping?", "I'm having trouble falling asleep."],
  [sleep, "How did you sleep last night?", "I was up all night."],
  [sleep, "Do you wake up because of the pain?", "Yes."],
  [sleep, "Is the pain disturbing your sleep?", "It interrupts my sleep."],
  [sleep, "Are you able to get a good night's sleep?", "The tooth has kept me up all night."],
  [sleep, "Has the tooth been keeping you awake?", "My sleep is interrupted by the pain."],
  [sleep, "Have you been able to sleep through the night?", "I haven't been able to sleep."],
  [sleep, "Do you wake up because of the tooth?", "It's waking me every night."],
  [quality, "What’s the pain like?", "It feels like my heartbeat."],
  [quality, "Can you describe what it feels like?", "It is pulsating."],
  [quality, "What type of pain is this on a scale of 1 to 10?", "It's throbbing, an 8."],
];
const negatives = [
  ["What brings you here today?", "The throbbing keeps me awake."],
  ["How do you feel today?", "I have a pulsating toothache."],
  ["Any other symptoms?", "I have a pulsating toothache."],
  ["What does a throbbing pain mean to you?", "It throbs."],
  ["Do you have trouble sleeping?", "I have no difficulty falling asleep."],
  ["Does it keep you from sleeping?", "I sleep well and it doesn't wake me."],
  ["Did you have trouble sleeping?", "I have not been losing sleep."],
  ["What does it feel like?", "It used to throb, but it doesn't any more."],
  ["Is it throbbing?", "It might be throbbing."],
  ["Does it throb?", "My husband says his tooth throbs."],
  ["How bad is it on a 0 to 10 scale?", "It's a deep, throbbing eight."],
  ["Where does it hurt?", "My tooth throbs and I can't sleep."],
  ["Did it begin last night?", "It started waking me up at night."],
  ["Is it throbbing?", "No, it's sharp."],
  ["Does it throb?", "It doesn't throb at all."],
  ["What does it feel like?", "I'm not sure if it's throbbing."],
  ["Sharp or throbbing?", "Yes."],
  ["Does it start on its own or wake you up at night?", "Yes."],
  ["Does it throb and wake you at night?", "Yes."],
  ["Is the pain throbbing?", "I can’t tell whether it throbs."],
  ["Does it affect your sleep?", "I sleep fine. It doesn't wake me up."],
  ["Do you have trouble sleeping?", "No trouble sleeping."],
  ["Does it bother you at night?", "It hurts in the evenings, but I sleep normally."],
  ["Can you sleep normally?", "Yes."],
  ["Do you wake up because of it?", "When I wake up in the morning I notice pain."],
  ["Does your child wake you up at night?", "My child wakes me up frequently."],
  ["Has the pain affected your sleep?", "My alarm wakes me up."],
  ["Try this medication before sleep.", "I can't sleep."],
  ["Would you like medication to help you sleep?", "It keeps me awake."],
  ["Please return if it starts throbbing.", "It throbs now."],
  ["Do you have a throbbing headache?", "My head is throbbing."],
  ["You told me the tooth throbs.", "Yes, it throbs."],
  ["What can I do to help you feel better?", "It's throbbing."],
  ["Does your tooth throb?", "Yes, my tooth does not throb."],
  ["What time do you go to sleep?", "I can't sleep."],
];
let count = 0;
function verify(messages, ids) {
  const got = evaluateDeterministicFacultyCriteria(input(messages)).filter(x => targets.includes(x.criterionId));
  assert.deepEqual(got.map(x => x.criterionId).sort(), ids.slice().sort(), JSON.stringify(messages));
  for (const item of got) {
    assert.equal(item.status, "met");
    assert.deepEqual(item.evidence.map(e => e.source), ["student-message", "patient-response"]);
    assert.deepEqual(item.evidence.map(e => e.messageId), ["q", "p"]);
  }
  count++;
}
for (const [id, q, a] of positives) verify([question(q), reply(a)], [id]);
for (const [q, a] of negatives) verify([question(q), reply(a)], []);
const both = [question("Does it throb? Does it keep you awake?"), reply("It throbs and keeps me awake.")];
verify(both, targets);
verify([question("How would you describe the pain?"), reply("It throbs and keeps me awake.")], [quality]);
verify([question("Can you sleep?"), reply("It throbs and keeps me awake.")], [sleep]);
verify([both[1]], []);
verify([both[0]], []);
verify([{ ...both[0], role: "mentor" }, both[1]], []);
verify([both[0], { ...both[1], role: "system" }], []);
verify([both[0], question("What else?", "other"), both[1]], []);
verify([reply("I cannot sleep.", "before"), question("What medications do you take?"), reply("None.")], []);
verify([question("What brings you in?", "start"), reply("It throbs.", "initial"), ...both], targets);
verify([...both, question("Does this keep you awake?", "more"), reply("It does.", "later")], targets);

// The nearby combined findings have their own requirements. A simple
// throbbing/sleep exchange must not auto-credit a specific intensity or trigger.
const supported = (id, messages, patientIds = messages.filter(m => m.role === "patient").map(m => m.id)) =>
  validateExplicitLearnerEvidence({
    criterion: rubric.criteria.find(c => c.id === id), messages,
    result: { learnerEvidenceMessageIds: messages.filter(m => m.role === "student").map(m => m.id),
      contextualPatientMessageIds: patientIds },
  }).valid;
for (const id of targets) {
  assert(!supported(id, both, []));
  assert(!supported(id, [...both, reply("Yes", "later")], ["later"]));
  assert(!supported(id, [question("What brings you in?"), both[1]]));
}
const characterize = [question("What does your tooth pain feel like? How severe is it?")];
assert(!supported("C5-IG-008", [...characterize, reply("It's deep and throbbing, about an 8.")]));
assert(supported("C5-IG-008", [...characterize, reply("A deep constant throbbing pain, 9/10.")]));
assert(!supported("C5-IG-008", [question("How severe is the pain?"), reply("A deep constant throbbing pain, 9/10.")]));
assert(!supported("C5-IG-008", [question("Would you call the pain a 9/10? Is it throbbing?"),
  reply("It is throbbing but I said 8, not 9/10.")]));
assert(supported("C5-IG-008", [question("How would you describe the pain?"),
  reply("It is a deep throbbing ache and it's constant."), question("How bad is it?", "qs"),
  reply("Nine out of ten.", "ps")]));
assert(!supported("C5-IG-009", [question("Is the pain spontaneous?"), reply("It comes on by itself.")]));
assert(!supported("C5-IG-009", [question("Is it bothering your sleep?"), reply("It wakes me up.")]));
assert(supported("C5-IG-009", [question("Does it start on its own or interrupt sleep?"),
  reply("It starts by itself and wakes me up.")]));
assert(!supported("C5-CF-004", [question("What brings you here?"), reply("Pain wakes me up at night.")]));
assert(supported("C5-CF-004", [question("Can it start on its own?"), reply("It starts without a trigger.")]));
assert(supported("C5-CF-004", [question("Does the pain wake you up?"), reply("It wakes me up at night.")]));
assert(!supported("C5-CF-004", [question("Do you have pain at night?"), reply("I sleep fine at night.")]));

const scripts = [
  [positives[0][1], positives[9][1], true],
  ["What is the pain like? How intense is it on a scale from zero to ten?", "Has your sleep been disrupted by the pain?", true],
  ["How bad is it from zero to ten?", "How do you cope with it?", false],
];
const evaluatedAt = "2026-12-29T00:00:00Z";
let replays = 0;
for (const [q1, q2, expected] of scripts) {
  const messages = [
    question("What brings you in?", "s0"), reply("I can barely sleep.", "p0"),
    question(q1, "s1"), reply(positives[0][2], "p1"),
    question(q2, "s2"), reply(positives[9][2], "p2"),
  ];
  for (const status of ["omitted", "met", "uncertain", "not-met"]) {
    const result = await evaluateSemanticFacultyCriteria({
      input: input(messages), evaluatedAt,
      generateText: async ({ messages: prompts }) => {
        const ids = JSON.parse(prompts[0].content).requestedCriteria.map(c => c.id);
        const results = targets.filter(id => ids.includes(id) && status !== "omitted").map(criterionId => ({
          criterionId, status, confidence: 0.95,
          learnerEvidenceMessageIds: ["s0", "s1", "s2"], contextualPatientMessageIds: ["p0", "p1", "p2"],
          evidenceExcerpts: [], rationale: "Synthetic model proposal for consistency tests.",
        }));
        return { text: JSON.stringify({ results }) };
      },
    });
    const evaluations = normalizeBidirectionalEvaluations({ caseId, evaluations:
      finalizeMissingSupportedCriteria({ caseId, evaluations: result.mergedEvaluations, evaluatedAt }) });
    assert(validateFacultyCriterionEvaluations(evaluations).valid);
    const score = scoreFacultyRubricEvaluations({ caseId, evaluations });
    const report = buildFacultyReport({ rubric, completedEvaluations: evaluations, score, generatedAt: evaluatedAt });
    for (const [i, id] of targets.entries()) {
      const matches = evaluations.filter(v => v.criterionId === id);
      assert.equal(matches.length, 1);
      assert.equal(score.criteria.find(c => c.criterionId === id).earnedPoints, Number(expected), id + " " + status);
      assert.equal(report.strengths.some(s => s.criterionId === id), expected);
      if (expected) {
        assert(!result.requestedCriterionIds.includes(id));
        assert.equal(matches[0].evaluationMethod, "deterministic");
        assert.deepEqual(matches[0].evidence.map(e => e.messageId), ["s" + (i + 1), "p" + (i + 1)]);
      }
    }
    assert.equal(score.criteria.find(c => c.criterionId === "C5-IG-008").earnedPoints, 0);
    replays++;
  }
}
console.log(count + " pain evidence checks and " + replays + " offline grading replays passed.");
