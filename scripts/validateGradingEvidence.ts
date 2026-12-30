import { buildFacultyComparisonRow } from "../src/lib/facultyRubric/report/comparison";
import { parseAndValidateAiFacultyEvaluationResponse } from "../src/lib/facultyRubric/evaluation/semanticSchema";
import assert from "node:assert/strict";
import { facultyRubrics } from "../src/lib/facultyRubric/caseRubrics";
import { recoverLearnerActions } from "../src/lib/facultyRubric/evaluation/learnerActions";
import { validateExplicitLearnerEvidence } from "../src/lib/facultyRubric/evaluation/semanticEvidenceRules";
import { finalizeMissingSupportedCriteria, normalizeBidirectionalEvaluations } from "../src/lib/facultyRubric/evaluation/finalization";
import type { FacultyCriterionEvaluation, FacultyEvaluationMessage } from "../src/lib/facultyRubric/evaluation/types";
import { scoreFacultyRubricEvaluations } from "../src/lib/facultyRubric/scoring";
import { buildFacultyReport } from "../src/lib/facultyRubric/report";

const parse = (text: string) => parseAndValidateAiFacultyEvaluationResponse({
  text, requestedCriterionIds: ["C1-MP-010"], messages: [],
}).success;
const empty = '{"results":[]}';
const fenced = '\x60\x60\x60json\n' + empty + '\n\x60\x60\x60';
assert(parse(empty) && parse(fenced) && parse("Here is the evaluation.\n" + fenced));
for (const broken of ["", "not JSON", "[]", "{}", '{"results":[', empty + empty,
  fenced + fenced, '{"results":null}', "missing end " + fenced.slice(0, -2)]) {
  assert(!parse(broken), "Invalid or ambiguous results must not become a grade");
}

const evaluatedAt = "2026-12-29T00:00:00Z";
function check(id: string, text: string, expected: boolean) {
  const rubric = facultyRubrics.find(r => r.criteria.some(c => c.id === id))!;
  const criterion = rubric.criteria.find(c => c.id === id)!;
  const message: FacultyEvaluationMessage = { id: "student-1", role: "student", content: text };
  const recovery = (m: FacultyEvaluationMessage, prior: FacultyCriterionEvaluation[] = []) =>
    recoverLearnerActions(rubric.caseId, [criterion], [m], prior, evaluatedAt);
  const actual = recovery(message);
  assert.equal(actual.length, expected ? 1 : 0, id + " " + text);
  for (const role of ["patient", "mentor", "system"] as const) {
    assert.deepEqual(recovery({ ...message, role }), []);
  }
  if (expected) {
    assert.deepEqual(actual[0].evidence, [{ source: "student-message", messageId: message.id, excerpt: text }]);
    assert(validateExplicitLearnerEvidence({
      criterion, result: { learnerEvidenceMessageIds: [message.id] }, messages: [message],
    }).valid, id);
    for (const status of ["met", "not-met", "uncertain"] as const) {
      const prior = [{ ...actual[0], status }];
      assert.deepEqual(recovery(message, prior), prior);
    }
  }
}

const positive = [
  ["C4-IG-001", "Any fever, swelling or drainage?"],
  ["C5-IG-001", "Any swelling, chills or fever?"],
  ["C1-MP-010", "You need hospital admission and oxygen."],
  ["C1-MP-010", "Our plan is to admit you for observation."],
  ["C2-MP-003", "We need IV antibiotics and blood tests including a lactate level."],
  ["C2-MP-007", "We need IV antibiotics and blood tests including a lactate level."],
  ["C2-CI-003", "The CT shows no deep-space extension. We should admit you."],
  ["C3-CI-004", "You have a right mandibular periapical abscess. May we proceed?"],
  ["C3-MP-001", "I’d like to drain this abscess. Do you agree?"],
  ["C3-MP-003", "We will avoid ibuprofen, review your dose and arrange urgent dental follow-up."],
  ["C3-MP-005", "Drainage is only temporary. You still need your dentist."],
  ["C3-MP-006", "Please come back if you have swelling or trouble breathing."],
  ["C4-CI-002", "Your findings suggest pulp necrosis with acute apical periodontitis."],
  ["C4-CI-005", "Your findings suggest pulp necrosis with acute apical periodontitis."],
  ["C4-MP-004", "Let's arrange an urgent visit at a sliding scale clinic."],
  ["C5-IG-005", "Does chewing on that side make things worse?"],
  ["C5-CI-002", "These findings suggest irreversible pulpitis. What questions do you have?"],
  ["C5-CI-005", "Antibiotics are not indicated."],
  ["C5-MP-004", "We should find a free clinic for urgent dental treatment."],
  ["C5-MP-005", "Return immediately for fever or trouble swallowing. Any questions?"],
];
const negative = [
  ["C4-IG-001", "Can you return if you have a fever?"],
  ["C5-IG-001", "Tell me what happened."],
  ["C1-MP-010", "A previous doctor discussed hospital admission."],
  ["C1-MP-010", "We should consider possible admission."],
  ["C2-MP-003", "I recommend avoiding IV antibiotics."],
  ["C2-MP-003", "We need blood tests, but no IV antibiotics."],
  ["C2-MP-007", "Do we need a lactate test?"],
  ["C2-MP-007", "Your lactate is high. We need monitoring."],
  ["C2-CI-003", "We need a scan to check for deep space involvement."],
  ["C2-CI-002", "This looks like cellulitis from a tooth infection with systemic symptoms."],
  ["C3-CI-004", "Could this be a right mandibular periapical abscess?"],
  ["C3-MP-001", "If symptoms worsen, we might drain the abscess."],
  ["C3-MP-003", "Please avoid an urgent dental visit."],
  ["C3-MP-005", "This is not temporary relief."],
  ["C3-MP-006", "Have you had fever or trouble breathing?"],
  ["C4-CI-002", "This is not a necrotic pulp."],
  ["C4-CI-005", "Do you know what acute apical periodontitis means?"],
  ["C4-MP-004", "Would a sliding scale help?"],
  ["C5-IG-005", "Do you chew gum?"],
  ["C5-CI-002", "We ruled out irreversible pulpitis. This is an infection."],
  ["C5-CI-005", "Antibiotics alone won't resolve this."],
  ["C5-MP-004", "You said you prefer a free clinic."],
  ["C5-MP-005", "Return next week."],
];
positive.forEach(([id, text]) => check(id, text, true));
negative.forEach(([id, text]) => check(id, text, false));

// Even when the model proposes credit, these messages are not explicit actions.
for (const [id, text] of [
  ["C1-MP-010", "If the situation gets worse, we will arrange hospital admission."],
  ["C2-MP-003", "We need to decide whether you require IV antibiotics."],
  ["C2-MP-007", "We should talk about the lactate level."],
  ["C3-MP-001", "We will not drain the abscess today."],
  ["C3-MP-001", "We won’t drain your abscess today."],
]) {
  check(id, text, false);
  const criterion = facultyRubrics.flatMap(r => r.criteria).find(c => c.id === id)!;
  assert(!validateExplicitLearnerEvidence({
    criterion, result: { learnerEvidenceMessageIds: ["s"] },
    messages: [{ id: "s", role: "student", content: text }],
  }).valid, text);
}

const fourth = facultyRubrics.find(r => r.caseId === "case-04")!;
function allergy(q: string, a: string) {
  return recoverLearnerActions(fourth.caseId, fourth.criteria, [
    { id: "s", role: "student", content: q },
    { id: "p", role: "patient", content: a },
  ], [], evaluatedAt).find(item => item.criterionId === "C4-IG-012");
}
assert.deepEqual(allergy("Do you have any allergies?", "Penicillin gives me hives.")?.evidence.map(e => e.messageId), ["s", "p"]);
assert(!allergy("Any allergies?", "I'm not sure about drug allergies."));
assert(!allergy("Any allergies?", "Pollen."));
assert(!allergy("Any food allergies?", "Penicillin gives me hives."));
assert(!allergy("What brings you in?", "I am allergic to penicillin."));

function report(content: string, unsafe = false) {
  const caseId = "case-03";
  const rubric = facultyRubrics.find(r => r.caseId === caseId)!;
  const message: FacultyEvaluationMessage = { id: "s", role: "student", content };
  const prior: FacultyCriterionEvaluation[] = unsafe ? [{
    criterionId: "C3-MP-007", caseId, status: "met", confidence: 1, evaluatedAt,
    evidence: [{ source: "student-message", messageId: "s", excerpt: content }],
    rationale: "Explicit recommendation", evaluationMethod: "ai-semantic",
  }] : [];
  const evaluations = recoverLearnerActions(caseId, rubric.criteria, [message], prior, evaluatedAt);
  const normalized = normalizeBidirectionalEvaluations({ caseId, evaluations:
    finalizeMissingSupportedCriteria({ caseId, evaluations, evaluatedAt }) });
  const score = scoreFacultyRubricEvaluations({ caseId, evaluations: normalized });
  const output = buildFacultyReport({ rubric, completedEvaluations: normalized, score, generatedAt: evaluatedAt });
  return { score, strength: output.strengths.find(s => s.criterionId === "C3-MP-007"),
    gap: output.improvementAreas.find(s => s.criterionId === "C3-MP-007") };
}
const avoids = report("We will avoid ibuprofen because of your ulcer history.");
assert.match(avoids.strength?.title ?? "", /avoiding NSAIDs/);
assert(!avoids.gap);
assert.equal(avoids.score.penaltyPoints, 0);
assert(!report("What brings you here?").strength);
assert(!report("Are you taking ibuprofen?").strength);
assert(!report("Do not avoid ibuprofen.").strength);
const recommends = report("Take ibuprofen for pain.", true);
assert(!recommends.strength && recommends.gap);
assert(recommends.score.penaltyPoints > 0);
console.log("Grading evidence, omitted actions, non-student messages and medication feedback passed.");

// A negative case finding and a prohibited recommendation have different
// semantics. Recognition of an absent finding must never trigger a penalty.
for (const caseId of ["case-04", "case-05"]) {
  const rubric = facultyRubrics.find(r => r.caseId === caseId)!;
  const criterion = rubric.criteria.find(c => c.name === "recognized-no-current-abscess-or-systemic-infection")!;
  const criterionId = criterion.id;
  const recognition: FacultyCriterionEvaluation = {
    caseId, criterionId, status: "met", confidence: 1, evaluatedAt,
    evaluationMethod: "ai-semantic", rationale: "The learner ruled out a current infection.",
    evidence: [{ source: "student-message", messageId: "s", excerpt: "There is no abscess or systemic infection." }],
  };
  function replay(entry?: FacultyCriterionEvaluation) {
    const evaluations = normalizeBidirectionalEvaluations({ caseId, evaluations:
      finalizeMissingSupportedCriteria({ caseId, evaluations: entry ? [entry] : [], evaluatedAt }) });
    const score = scoreFacultyRubricEvaluations({ caseId, evaluations });
    const row = buildFacultyComparisonRow(criterion, evaluations.find(e => e.criterionId === criterionId));
    return { item: score.criteria.find(c => c.criterionId === criterionId)!, score, row };
  }
  const correct = replay(recognition);
  assert.equal(correct.item.penaltyPoints, 0, criterionId);
  assert.equal(correct.item.earnedPoints, 0);
  assert.equal(correct.item.observedValue, false);
  assert.equal(correct.row.result, "Met");
  assert.equal(correct.row.student, "Yes");
  assert.equal(correct.row.expected, "Yes");
  const missing = replay();
  assert.equal(missing.item.penaltyPoints, 0);
  assert.equal(missing.item.earnedPoints, 0);
  assert.equal(missing.row.result, "Missed");
  assert.equal(missing.score.possiblePoints, correct.score.possiblePoints);
  assert.equal(correct.score.possiblePoints, caseId === "case-04" ? 35 : 38);
  const review = replay({ ...recognition, status: "uncertain" });
  assert.equal(review.item.penaltyPoints, 0);
  assert.equal(review.row.result, "Uncertain");
  const incorrect = replay({ ...recognition, status: "not-met", observedValue: true,
    rationale: "The learner diagnosed a current abscess.",
    evidence: [{ source: "student-message", messageId: "s", excerpt: "You have an abscess." }] });
  assert.equal(incorrect.item.penaltyPoints, 1);
  assert.equal(incorrect.row.result, "Incorrect finding");
}
console.log("Absent infection, missing evidence, uncertainty and explicit contrary findings passed.");
