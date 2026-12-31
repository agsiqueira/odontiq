export function shouldPreserveValidCompletedAttempt(input: {
  generationStatus?: string;
  integrityStatus?: string;
  hasEvaluation: boolean;
  hasScore: boolean;
  hasReport: boolean;
}) {
  return (
    input.generationStatus === "COMPLETE" &&
    input.integrityStatus === "VALID" &&
    input.hasEvaluation &&
    input.hasScore &&
    input.hasReport
  );
}

export const ATTEMPT_LIMIT = 10;

// Reserve a slot for the most recent pass even after many practice attempts.
export function selectRetainedAttemptIds(
  currentAttemptId: string,
  newestAttemptIds: readonly string[],
  limit = ATTEMPT_LIMIT,
  passedId?: string,
) {
  const retained = [
    currentAttemptId,
    ...newestAttemptIds.filter((id) => id !== currentAttemptId),
  ].slice(0, limit);
  if (passedId && limit > 1 && newestAttemptIds.includes(passedId) && !retained.includes(passedId)) {
    retained[retained.length - 1] = passedId;
  }
  return retained;
}
