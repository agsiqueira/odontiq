import { requireAppUser } from "@/lib/requireAppUser";
import { isEncounterDocument } from "@/lib/encounter/encounterDocument";
import { completedAttemptRepository } from "@/lib/persistence/repositories/completedAttemptRepository";

export const runtime = "nodejs";

// A return visit may be on a different device. Read only the owned attempt,
// without starting report generation or exposing evaluator data.
export async function GET(request: Request, context: { params: Promise<{ attemptId: string }> }) {
  const user = await requireAppUser();
  const { attemptId } = await context.params;
  const caseId = new URL(request.url).searchParams.get("caseId");
  const attempt = await completedAttemptRepository.findOwnedByAttemptId(user.id, attemptId);
  const doc = attempt?.encounter.encounterData;
  if (!attempt || !caseId || attempt.caseId !== caseId || !isEncounterDocument(doc) ||
      doc.caseId !== caseId || (doc.attemptId && doc.attemptId !== attemptId)) {
    return Response.json({ error: "attempt_not_found" }, { status: 404 });
  }
  return Response.json({
    caseId, attemptId,
    savedAt: doc.timing.completedAt ?? doc.updatedAt,
    conversationHistory: doc.messages.map(({ role, text, timestamp, id }) => ({ role, text, timestamp, id })),
    coveredFacts: doc.disclosedFacts,
    coveredChecklistItems: doc.checklistCoverage.itemIds,
    examinationsViewed: doc.examinations,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
