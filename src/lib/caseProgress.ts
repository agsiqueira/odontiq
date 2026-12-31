import { FINAL_FACULTY_RUBRIC_POLICY } from "./facultyRubric/calibration/policy";

export type AttemptStatus = "passed" | "not-passed" | "preparing" | "interrupted";
export type CaseStatus = AttemptStatus | "active" | "new";

export type AttemptSummary = {
  attemptId: string;
  date: string | null;
  status: AttemptStatus;
};

export type CaseProgress = {
  caseId: string;
  activeAt: string | null;
  // The server and device store both return newest first.
  attempts: AttemptSummary[];
};

export type AttemptResult = {
  generationStatus: string;
  integrityStatus: string;
  passed: boolean;
  percentage: number | null;
};

export function attemptStatus(result: AttemptResult): AttemptStatus {
  if (result.generationStatus === "PENDING" || result.generationStatus === "IN_PROGRESS") {
    return "preparing";
  }
  if (
    result.generationStatus !== "COMPLETE" || result.integrityStatus !== "VALID" ||
    result.percentage === null || !Number.isFinite(result.percentage)
  ) {
    return "interrupted";
  }
  // The rubric checks the unrounded score. A displayed 84 alone is insufficient.
  return result.passed && result.percentage >= FINAL_FACULTY_RUBRIC_POLICY.passingScorePercentage
    ? "passed"
    : "not-passed";
}

export function hasPassed(progress: CaseProgress) {
  return progress.attempts.some(attempt => attempt.status === "passed");
}

export function caseStatus(progress: CaseProgress): CaseStatus {
  if (progress.activeAt) return "active";
  const latest = progress.attempts[0]?.status;
  if (latest === "preparing" || latest === "interrupted") return latest;
  return hasPassed(progress) ? "passed" : latest ?? "new";
}
