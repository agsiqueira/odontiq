import assert from "node:assert/strict";
import { facultyRubrics } from "../src/lib/facultyRubric/caseRubrics";
import { recoverLearnerActions } from "../src/lib/facultyRubric/evaluation/learnerActions";
import { validateExplicitLearnerEvidence } from "../src/lib/facultyRubric/evaluation/semanticEvidenceRules";
import { finalizeMissingSupportedCriteria, normalizeBidirectionalEvaluations } from "../src/lib/facultyRubric/evaluation/finalization";
import type { FacultyCriterionEvaluation, FacultyEvaluationMessage } from "../src/lib/facultyRubric/evaluation/types";
import { scoreFacultyRubricEvaluations } from "../src/lib/facultyRubric/scoring";
import { buildFacultyReport } from "../src/lib/facultyRubric/report";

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
  ["C1-MP-010", "You need hospital admission and oxygen."],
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
