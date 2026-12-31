import { attemptStatus, hasPassed, type AttemptResult, type CaseProgress } from "../../caseProgress";

type ProgressionAttempt = AttemptResult & {
  caseId: string;
  attemptId: string;
  completedAt: Date | null;
  createdAt?: Date;
};

type ActiveEncounter = {
  id: string;
  caseId: string;
  updatedAt: Date;
};

export type HomeProgressionRepositoryContract = {
  listByUser(userId: string): Promise<ProgressionAttempt[]>;
};

export type HomeEncounterRepositoryContract = {
  findActiveByUserAndCase(
    userId: string,
    caseId: string,
  ): Promise<ActiveEncounter | null>;
};

export class HomeProgressionService {
  constructor(
    private readonly attempts: HomeProgressionRepositoryContract,
    private readonly encounters: HomeEncounterRepositoryContract,
    private readonly caseIds: readonly string[],
  ) {}

  async getProgression(userId: string) {
    const [attempts, activeEncountersByCase] = await Promise.all([
      this.attempts.listByUser(userId),
      Promise.all(
        this.caseIds.map((caseId) =>
          this.encounters.findActiveByUserAndCase(userId, caseId),
        ),
      ),
    ]);
    const activeEncounters = activeEncountersByCase
      .filter((encounter): encounter is ActiveEncounter => Boolean(encounter))
      .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime());
    const activeEncounter = activeEncounters[0] ?? null;
    const caseProgress: CaseProgress[] = this.caseIds.map(caseId => ({
      caseId,
      activeAt: activeEncounters.find(item => item.caseId === caseId)?.updatedAt.toISOString() ?? null,
      attempts: attempts.filter(item => item.caseId === caseId).map(item => ({
        attemptId: item.attemptId,
        date: (item.completedAt ?? item.createdAt)?.toISOString() ?? null,
        status: attemptStatus(item),
      })),
    }));
    // Preserve the existing progression contract for encounter onboarding.
    const completedCases = caseProgress.filter(hasPassed).map(item => item.caseId);
    const recommended = this.caseIds.find(caseId => !completedCases.includes(caseId));
    const currentStatus = activeEncounter ? "resume" : recommended ? "recommend" : "complete";
    return {
      caseProgress,
      completedCases,
      activeEncounter: activeEncounter ? toActiveEncounterResponse(activeEncounter) : null,
      activeEncounters: activeEncounters.map(toActiveEncounterResponse),
      recommendedCase: !activeEncounter && recommended ? {
        caseId: recommended,
        action: attempts.some(attempt => attempt.caseId === recommended)
          ? ("retry" as const)
          : ("start" as const),
      } : null,
      currentStatus,
    };
  }
}

function toActiveEncounterResponse(encounter: ActiveEncounter) {
  return {
    id: encounter.id,
    caseId: encounter.caseId,
    updatedAt: encounter.updatedAt.toISOString(),
  };
}
