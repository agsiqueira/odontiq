import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { HomeProgressionService } from "../src/lib/persistence/services/homeProgressionService";
import {
  ReportAttemptNotFoundError,
  ReportsService,
} from "../src/lib/persistence/services/reportsService";

async function main() {
  const attempts = [
    {
      attemptId: "case-1-newest",
      caseId: "case-01",
      generationStatus: "COMPLETE",
      integrityStatus: "VALID",
      percentage: 90,
      passed: true,
      completedAt: new Date("2026-07-12T12:00:00.000Z"),
    },
    {
      attemptId: "case-1-older",
      caseId: "case-01",
      generationStatus: "FAILED",
      integrityStatus: "INVALID",
      percentage: null,
      passed: false,
      completedAt: new Date("2026-07-12T11:00:00.000Z"),
    },
    {
      attemptId: "case-2",
      caseId: "case-02",
      generationStatus: "COMPLETE",
      integrityStatus: "VALID",
      percentage: 88,
      passed: true,
      completedAt: new Date("2026-07-12T10:00:00.000Z"),
    },
  ];
  const reportRepository = {
    async listByUser() {
      return attempts;
    },
    async findOwnedByAttemptId(_userId: string, attemptId: string) {
      if (attemptId !== "case-1-newest") return null;
      return {
        ...attempts[0],
        encounter: {
          encounterData: {
            schemaVersion: 1,
            caseId: "case-01",
            encounterVersion: 1,
            messages: [
              {
                id: "student-1",
                role: "student",
                text: "What brings you in?",
                timestamp: "2026-07-12T11:59:00.000Z",
              },
              {
                id: "patient-1",
                role: "patient",
                text: "My tooth hurts.",
                timestamp: "2026-07-12T11:59:01.000Z",
              },
            ],
            examinations: [],
            lifecycleEvents: [],
            disclosedFacts: [],
            checklistCoverage: { itemIds: [], evidence: [] },
            timing: { activeDurationMs: 1, pausedDurationMs: 0 },
            createdAt: "2026-07-12T11:58:00.000Z",
            updatedAt: "2026-07-12T12:00:00.000Z",
          },
        },
        facultyEvaluation: { data: { status: "complete" } },
        facultyScore: { data: { percentage: 90 } },
        facultyReport: { data: { caseId: "case-01" } },
      };
    },
  };
  const reports = new ReportsService(reportRepository);
  const dashboard = await reports.getDashboard("user-1");
  assert.equal(dashboard.length, 2);
  assert.equal(
    dashboard.find((item) => item.caseId === "case-01")?.latestAttemptId,
    "case-1-newest",
  );
  assert.deepEqual(await reports.getReport("user-1", "case-1-newest"), {
    caseId: "case-01",
    generationStatus: "COMPLETE",
    integrityStatus: "VALID",
    generationStartedAt: null,
    generationError: null,
    completedAt: "2026-07-12T12:00:00.000Z",
    evaluation: { status: "complete" },
    score: { percentage: 90 },
    report: { caseId: "case-01" },
    transcript: [
      {
        id: "student-1",
        role: "student",
        text: "What brings you in?",
        timestamp: "2026-07-12T11:59:00.000Z",
      },
      {
        id: "patient-1",
        role: "patient",
        text: "My tooth hurts.",
        timestamp: "2026-07-12T11:59:01.000Z",
      },
    ],
  });
  await assert.rejects(
    () => reports.getReport("user-2", "not-owned"),
    ReportAttemptNotFoundError,
  );

  const progression = new HomeProgressionService(
    { async listByUser() { return attempts; } },
    { async findActiveByUserAndCase() { return null; } },
    ["case-01", "case-02", "case-03", "case-04", "case-05"],
  );
  const next = await progression.getProgression("user-1");
  assert.deepEqual(next.completedCases, ["case-01", "case-02"]);
  assert.equal(next.currentStatus, "recommend");
  assert.equal(next.recommendedCase?.caseId, "case-03");

  const activeProgression = new HomeProgressionService(
    { async listByUser() { return attempts; } },
    {
      async findActiveByUserAndCase(_userId: string, caseId: string) {
        return caseId === "case-04"
          ? {
              id: "active-1",
              caseId,
              updatedAt: new Date("2026-07-12T13:00:00.000Z"),
            }
          : null;
      },
    },
    ["case-01", "case-02", "case-03", "case-04", "case-05"],
  );
  const activeResult = await activeProgression.getProgression("user-1");
  assert.equal(activeResult.currentStatus, "resume");
  assert.deepEqual(
    activeResult.activeEncounters.map((encounter) => encounter.caseId),
    ["case-04"],
  );

  assert.deepEqual(activeResult.caseProgress.find(row => row.caseId === "case-04"), {
    caseId: "case-04", activeAt: "2026-07-12T13:00:00.000Z", attempts: [],
  });
  assert.deepEqual(next.caseProgress[0].attempts, [
    {attemptId: "case-1-newest", date: "2026-07-12T12:00:00.000Z", status: "passed"},
    {attemptId: "case-1-older", date: "2026-07-12T11:00:00.000Z", status: "interrupted"},
  ]);
  attempts.unshift({
    ...attempts[0], attemptId: "later-practice", passed: false, percentage: 72,
  });
  const afterPractice = await progression.getProgression("user-1");
  assert.deepEqual(afterPractice.completedCases, ["case-01", "case-02"]);
  assert.deepEqual(afterPractice.caseProgress[0].attempts.map(item => item.status),
    ["not-passed", "passed", "interrupted"]);
  assert.doesNotMatch(JSON.stringify(afterPractice.caseProgress), /percentage|score|transcript|evaluation/);

  const reportComponent = await readFile("src/components/CanonicalCaseReport.tsx", "utf8");
  const dashboardHook = await readFile("src/hooks/useLearnerCases.ts", "utf8");
  assert(reportComponent.includes("/api/reports/${encodeURIComponent(attemptId)}"));
  assert(!reportComponent.includes("readCompletedEncounterAttempt"));
  assert(dashboardHook.includes('fetch("/api/home/progression"'));
  assert(dashboardHook.includes("cachedCards(patients)"));
  assert(dashboardHook.includes("readEncounterSnapshots()"));
  assert(dashboardHook.includes("readCompletedEncounterStore()"));

  console.log("Server-backed dashboard validation passed.");
}

void main();
