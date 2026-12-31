import assert from "node:assert/strict";
import { attemptStatus, type AttemptSummary } from "../src/lib/caseProgress";
import { buildPatientCardPresentation, describePatient, reportHref } from "../src/lib/patientCardPresentation";
import { CASES } from "../src/lib/cases";
import { readFile } from "node:fs/promises";

const readSource = (relativePath: string) =>
  readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");

const [
  dashboardSource,
  dashboardApiSource,
  reportsServiceSource,
  persistenceSource,
  learnerReportSource,
  facultyReportSource,
] = await Promise.all([
  Promise.all(["src/components/PatientProfileCard.tsx", "src/components/MyCases.tsx",
    "src/lib/patientCardPresentation.ts"].map(readSource)).then(parts => parts.join("\n")),
  readSource("src/app/api/reports/dashboard/route.ts"),
  readSource("src/lib/persistence/services/reportsService.ts"),
  readSource("src/lib/persistence/completedAttemptClient.ts"),
  readSource("src/components/LearnerCaseReport.tsx"),
  readSource("src/components/FacultyCaseReport.tsx"),
]);

for (const prohibited of [
  "card.score",
  "formatScore",
  "score?: number",
  "score: attempt.percentage",
  "score: summary.facultyRubricScore",
]) {
  assert(
    !dashboardSource.includes(prohibited),
    `reports dashboard exposes a card percentage through: ${prohibited}`,
  );
}
assert.doesNotMatch(dashboardSource, />\s*\{?[^<\n]*%[^<\n]*\}?\s*</);
assert.doesNotMatch(dashboardSource, /aria-(?:label|description)=.*(?:score|percent)/i);
assert.doesNotMatch(dashboardSource, /title=.*(?:score|percent)/i);
assert.doesNotMatch(dashboardSource, /justify-between[^"\n]*score|score[^"\n]*justify-between/i);

for (const preserved of [
  "View report", "Passed", "Not passed", "Preparing report", "In progress",
  "Report interrupted", "Not started", "card.patientName", "card.openingStatement",
  "getCaseDisplayLabel(patientCase.id)", "cases passed", "displayDate(attempt.date)",
]) {
  assert(dashboardSource.includes(preserved), `My Cases lost: ${preserved}`);
}
assert.doesNotMatch(dashboardSource, /cases completed|"Completed"|percentage/);
const result = { generationStatus: "COMPLETE", integrityStatus: "VALID", passed: true, percentage: 84 };
assert.equal(attemptStatus(result), "passed");
assert.equal(attemptStatus({ ...result, passed: false }), "not-passed");
assert.equal(attemptStatus({ ...result, percentage: 83 }), "not-passed");
assert.equal(attemptStatus({ ...result, percentage: null }), "interrupted");
assert.equal(attemptStatus({ ...result, integrityStatus: "INVALID" }), "interrupted");
assert.equal(attemptStatus({ ...result, generationStatus: "FAILED" }), "interrupted");
for (const generationStatus of ["PENDING", "IN_PROGRESS"]) {
  assert.equal(attemptStatus({ ...result, generationStatus }), "preparing");
}

for (const raw of CASES) {
  const patient = describePatient(raw);
  assert(!("title" in patient || "urgency" in patient || "assets" in patient));
  const card = (statuses: AttemptSummary["status"][], activeAt: string | null = null) =>
    buildPatientCardPresentation(patient, {
      caseId: raw.id, activeAt, attempts: statuses.map((status, index) => ({
        status, date: null, attemptId: `test/${index}+a`,
      })),
    });
  assert.equal(card([]).primary.label, "Start consultation");
  assert.equal(card(["not-passed"]).primary.label, "Try again");
  const saved = card(["not-passed", "passed"]);
  assert.equal(saved.passed, true);
  assert.equal(saved.status, "passed");
  assert.equal(saved.latestResult, "not-passed");
  assert.equal(saved.primary.href, `/reports/${raw.id}?attemptId=test%2F0%2Ba`);
  assert.equal(reportHref(raw.id, saved.attempts[1]), `/reports/${raw.id}?attemptId=test%2F1%2Ba`);
  assert.equal(saved.secondary?.href, `/encounter/${raw.id}`);
  for (const status of ["preparing", "interrupted"] as const) {
    const pending = card([status, "passed"]);
    assert.equal(pending.status, status);
    assert.equal(pending.passed, true);
    assert.equal(pending.primary.href, saved.primary.href);
  }
  const resumed = card(["passed"], "2026-12-29T13:00:00.000Z");
  assert.equal(resumed.primary.label, "Resume consultation");
  assert.equal(resumed.passed, true);
}

// The legacy reports API, persisted artifacts, faculty scoring and learner PDF stay intact.
assert.match(dashboardApiSource, /getDashboard/);
assert.match(reportsServiceSource, /percentage: attempt\.percentage/);
assert.match(reportsServiceSource, /passed: attempt\.passed/);
assert.match(persistenceSource, /score: summary\.facultyRubricScore/);
assert.match(persistenceSource, /percentage: summary\.facultyRubricScore\?\.percentage/);
assert.match(facultyReportSource, /facultyReport\.overallScore\.percentage/);
assert.doesNotMatch(learnerReportSource, /Overall score|overallScore\.percentage/);

console.log("Reports dashboard no-percentage validation passed.");
