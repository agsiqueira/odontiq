import type { OdontIQCase } from "./cases";
import { getCaseDisplayLabel } from "./caseDisplay";
import { caseStatus, hasPassed, type AttemptSummary, type CaseProgress, type CaseStatus } from "./caseProgress";

// Only send the information available to learners before the consultation.
export function describePatient(patientCase: OdontIQCase) {
  return {
    caseId: patientCase.id,
    caseLabel: getCaseDisplayLabel(patientCase.id),
    patientName: patientCase.patientName,
    photo: patientCase.assets.rest,
    age: patientCase.age,
    duration: patientCase.estimatedTime,
    openingStatement: patientCase.openingStatement,
  };
}

export type Patient = ReturnType<typeof describePatient>;

export const statusLabels = {
  new: "Not started",
  active: "In progress",
  preparing: "Preparing report",
  interrupted: "Report interrupted",
  passed: "Passed",
  "not-passed": "Not passed",
} satisfies Record<CaseStatus, string>;

export function reportHref(caseId: string, attempt: AttemptSummary) {
  return `/reports/${caseId}?attemptId=${encodeURIComponent(attempt.attemptId)}`;
}

export function buildPatientCardPresentation(patient: Patient, progress: CaseProgress) {
  const { attempts, activeAt } = progress;
  const status = caseStatus(progress);
  const latest = attempts[0];
  const passed = hasPassed(progress);
  const encounter = `/encounter/${patient.caseId}`;
  const report = latest && reportHref(patient.caseId, latest);
  const actions = {
    new: { label: "Start consultation", href: encounter },
    active: { label: "Resume consultation", href: encounter },
    preparing: { label: "View progress", href: report },
    interrupted: { label: "Recover report", href: report },
    passed: { label: "View latest report", href: report },
    "not-passed": { label: "Try again", href: encounter },
  };
  const secondary = status === "passed"
    ? { label: "Practice again", href: encounter }
    : status === "not-passed"
      ? { label: "View report", href: report }
      : undefined;

  return {
    ...patient, attempts, activeAt, passed, status,
    primary: actions[status], secondary,
    latestResult: passed && latest?.status === "not-passed" ? latest.status : null,
  };
}

export type PatientCardPresentation = ReturnType<typeof buildPatientCardPresentation>;
