import "server-only";

import {
  getAIProvider,
  type AIProviderResponse,
  type AITextGenerationInput,
} from "@/lib/ai";
import { facultyRubrics } from "../caseRubrics";
import type { FacultyRubricCriterion } from "../types";
import { recoverLearnerActions } from "./learnerActions";
import { evaluateDeterministicFacultyCriteria } from "./deterministic";
import { mergeFacultyCriterionEvaluations } from "./merge";
import {
  buildFacultyConversationExchanges,
  buildFacultySemanticEvaluationUserPrompt,
  buildFacultyRetryPrompt,
  needsCompactTranscript,
  COMPACT_GRADING_PROMPT,
  FACULTY_SEMANTIC_EVALUATION_SYSTEM_PROMPT,
} from "./semanticPrompt";
import {
  parseAndValidateAiFacultyEvaluationResponse,
  type AiFacultyCriterionEvaluation,
} from "./semanticSchema";
import type {
  FacultyCriterionEvaluation,
  FacultyCriterionEvaluationValidationIssue,
  FacultyEvaluationEvidence,
  FacultyEvaluationInput,
  FacultyEvaluationMessage,
} from "./types";
import { normalizeFacultyEvaluationInput } from "./evidence";
import { validateFacultyCriterionEvaluation } from "./validation";
import {
  assessUncertainEvidence,
  validateExplicitLearnerEvidence,
  validateTargetedSemanticEvidence,
} from "./semanticEvidenceRules";
import { evaluateFacultySemanticWithRetry } from "./retry";
import { buildSemanticProviderFailureToken } from "./providerFailure";

export type FacultySemanticEvaluationModel = (
  input: AITextGenerationInput,
) => Promise<AIProviderResponse>;

export type EvaluateSemanticFacultyCriteriaInput = {
  input: FacultyEvaluationInput;
  deterministicEvaluations?: FacultyCriterionEvaluation[];
  generateText?: FacultySemanticEvaluationModel;
  evaluatedAt?: string;
  batchSize?: number;
};

export type EvaluateSemanticFacultyCriteriaResult = {
  semanticEvaluations: FacultyCriterionEvaluation[];
  mergedEvaluations: FacultyCriterionEvaluation[];
  rejected: FacultyCriterionEvaluationValidationIssue[];
  requestedCriterionIds: string[];
};

const semanticEvaluationModes = new Set([
  "conversation-question",
  "finding-elicitation",
  "clinical-statement",
  "recommendation",
  "patient-education",
  "shared-decision-making",
  "procedural-choice",
]);

const defaultBatchSize = 4;
const semanticMaxTokens = 2_400;

export async function evaluateSemanticFacultyCriteria({
  input,
  deterministicEvaluations,
  generateText,
  evaluatedAt = new Date().toISOString(),
  batchSize = defaultBatchSize,
}: EvaluateSemanticFacultyCriteriaInput): Promise<EvaluateSemanticFacultyCriteriaResult> {
  const normalizedInput = normalizeFacultyEvaluationInput(input);
  const rubric = getFacultyRubric(normalizedInput.caseId);

  if (!rubric) {
    return {
      semanticEvaluations: [],
      mergedEvaluations: deterministicEvaluations ?? [],
      rejected: [
        {
          code: "invalid-case-id",
          message: `${normalizedInput.caseId} is not a known faculty rubric case.`,
          caseId: normalizedInput.caseId,
        },
      ],
      requestedCriterionIds: [],
    };
  }

  const deterministic =
    deterministicEvaluations ??
    evaluateDeterministicFacultyCriteria(normalizedInput);
  const candidateCriteria = getSemanticFacultyCriteria({
    criteria: rubric.criteria,
    deterministicEvaluations: deterministic,
  });

  if (candidateCriteria.length === 0) {
    return {
      semanticEvaluations: [],
      mergedEvaluations: deterministic,
      rejected: [],
      requestedCriterionIds: [],
    };
  }

  const textGenerator = generateText ?? getDefaultSemanticTextGenerator();
  const semanticEvaluations: FacultyCriterionEvaluation[] = [];
  const rejected: FacultyCriterionEvaluationValidationIssue[] = [];

  // A report may split one repeatedly malformed batch. Each half gets a
  // single request. Never replay earlier batches or split transport errors.
  const compactFirst = needsCompactTranscript(normalizedInput);
  let splitAvailable = true;
  for (const [batchIndex, batch] of chunkCriteria(candidateCriteria, batchSize).entries()) {
    let malformed = 0;
    let correction = "";
    const request = async (criteria: FacultyRubricCriterion[], attempt: 1 | 2 | "left" | "right") => {
      // Transport errors reuse the initial contract. Corrections and split
      // requests always use the compact, role-specific reference table.
      const compact = compactFirst || malformed > 0
        ? buildFacultyRetryPrompt(normalizedInput, criteria) : undefined;
      const system = compact ? COMPACT_GRADING_PROMPT : FACULTY_SEMANTIC_EVALUATION_SYSTEM_PROMPT;
      let response;
      try {
        response = await textGenerator({
          systemPrompt: malformed === 0 ? system : system +
            '\n\nCORRECTION: The prior response could not be parsed or validated. Return one complete JSON object with a results array. Use only current criterion IDs. Omit absent items. No Markdown, commentary or trailing text.' + correction,
          temperature: 0,
          maxTokens: semanticMaxTokens,
          messages: [{
            role: "user",
            content: compact?.content ?? buildFacultySemanticEvaluationUserPrompt({
              caseId: rubric.caseId, criteria, input: normalizedInput,
            }),
          }],
        });
      } catch (error) {
        throw new Error(buildSemanticProviderFailureToken(batchIndex + 1, error));
      }
      const parsed = parseAndValidateAiFacultyEvaluationResponse({
        text: response.text,
        requestedCriterionIds: compact?.ids ?? criteria.map(c => c.id),
        messages: compact?.transcript ?? normalizedInput.messages,
        compact: Boolean(compact),
      });
      const brokenItem = parsed.issues.some(issue =>
        issue.code === "invalid-ai-result-shape" || issue.code === "duplicate-ai-criterion-id");
      if (!parsed.success || brokenItem || (compact && parsed.issues.length)) {
        malformed++;
        const field = parsed.success ? parsed.invalidField : undefined;
        const codes = [...new Set(parsed.issues.map(issue => issue.code))];
        correction = field
          ? " The invalid or missing field was " + field + ". Only supply criterionId, status, numeric confidence, citations (one array of transcript IDs), and rationale for supported findings."
          : brokenItem ? " Output each requested criterion at most once."
          : codes.includes("invalid-ai-message-id") && compact
            ? " Use only S IDs for students and P IDs for patients. Allowed citations: " +
              compact.transcript.map(m => m.id).join(", ") +
              ". Never cite an exam or event ID. If no student message supports the finding, omit it."
          : codes.includes("invented-ai-evidence-excerpt") ? " Provide citations only. Do not generate quotations."
          : codes.includes("unknown-ai-criterion-id") ? " Only return criterion IDs in requestedCriteria."
          : "";
        // Never log prompts, learner/patient text, provider bodies, or IDs
        // returned by the model. Keep only bounded diagnostic fields.
        console.warn("Faculty grading response rejected", JSON.stringify({
          caseId: rubric.caseId, batch: batchIndex + 1, attempt,
          count: criteria.length, length: response.text.length, field, codes,
          reason: !parsed.success ? parsed.formatError : brokenItem ? "invalid-item" : "invalid-evidence",
        }));
        throw new Error('semantic_batch_' + (batchIndex + 1) + '_invalid_top_level_response');
      }
      if (process.env.NODE_ENV !== "production") {
        console.info("Faculty semantic response diagnostics.", {
          caseId: rubric.caseId, batchNumber: batchIndex + 1, attemptNumber: attempt,
          provider: response.diagnostics?.provider ?? "injected",
          responseLength: response.text.length, semanticItemsAccepted: parsed.results.length,
          rejected: parsed.issues.map(issue => issue.code),
        });
      }
      if (!compact) return parsed;
      const results = parsed.results.map(compact.restore);
      if (malformed > 0) console.info("Faculty grading retry validated", JSON.stringify({
        caseId: rubric.caseId, batch: batchIndex + 1, attempt, count: criteria.length,
      }));
      return { ...parsed, results };
    };

    let parseResult;
    try {
      parseResult = await evaluateFacultySemanticWithRetry({
        evaluate: attempt => request(batch, attempt),
      });
    } catch (error) {
      if (malformed !== 2 || !splitAvailable || batch.length < 2) throw error;
      splitAvailable = false;
      const middle = Math.ceil(batch.length / 2);
      const left = await request(batch.slice(0, middle), "left");
      const right = await request(batch.slice(middle), "right");
      // Only merge after BOTH subsets have independently passed validation.
      parseResult = { results: [...left.results, ...right.results], issues: [] };
      console.info("Faculty grading batch recovered", JSON.stringify({
        caseId: rubric.caseId, batch: batchIndex + 1, count: batch.length,
      }));
    }

    rejected.push(...parseResult.issues);

    for (const aiResult of parseResult.results) {
      const criterion = batch.find(
        (candidate) => candidate.id === aiResult.criterionId,
      );

      if (!criterion) {
        rejected.push({
          code: "unknown-ai-criterion-id",
          message: `${aiResult.criterionId} was not requested for semantic evaluation.`,
          caseId: rubric.caseId,
          criterionId: aiResult.criterionId,
        });
        continue;
      }

      if (compactFirst && aiResult.status === "uncertain") {
        const assessment = assessUncertainEvidence(criterion, aiResult, normalizedInput.messages);
        if (assessment === "unsupported") {
          rejected.push({
            code: "unsupported-targeted-evidence",
            message: "No related student contribution supported this uncertainty flag.",
            caseId: rubric.caseId,
            criterionId: criterion.id,
          });
        }
        if (assessment !== "review") continue;
      }

      const targetedEvidence = validateTargetedSemanticEvidence({
        criterionId: criterion.id,
        criterionName: criterion.name,
        result: aiResult,
        messages: normalizedInput.messages,
      });
      if (aiResult.status === "met" && targetedEvidence.applicable && !targetedEvidence.valid) {
        rejected.push({
          code: "unsupported-targeted-evidence",
          message:
            "The targeted criterion requires direct learner-authored evidence; generic, unrelated, or patient-only evidence was ignored.",
          caseId: rubric.caseId,
          criterionId: aiResult.criterionId,
        });
        continue;
      }

      const explicitLearnerEvidence = validateExplicitLearnerEvidence({
        criterion,
        result: aiResult,
        messages: normalizedInput.messages,
      });
      if (aiResult.status === "met" && !explicitLearnerEvidence.valid) {
        rejected.push({
          code: "unsupported-targeted-evidence",
          message: `The claimed learner behavior was not explicitly demonstrated (${explicitLearnerEvidence.reason}).`,
          caseId: rubric.caseId,
          criterionId: aiResult.criterionId,
        });
        continue;
      }

      const evaluation = convertAiResultToFacultyEvaluation({
        caseId: rubric.caseId,
        aiResult,
        messages: normalizedInput.messages,
        evaluatedAt,
      });
      // An explicit negative still blocks recovery of a positive action.
      // Do not present unrelated model references as proof of an omission.
      if (compactFirst && aiResult.status === "not-met" && criterion.expectedValue !== false &&
          (!explicitLearnerEvidence.valid || (targetedEvidence.applicable && !targetedEvidence.valid))) {
        evaluation.evidence = [];
        evaluation.rationale = "The cited messages did not establish this criterion.";
      }
      const validation = validateFacultyCriterionEvaluation(evaluation);

      if (!validation.valid) {
        rejected.push(...validation.issues);
        continue;
      }

      semanticEvaluations.push(evaluation);
    }
  }

  const mergeResult = mergeFacultyCriterionEvaluations({
    caseId: rubric.caseId,
    current: deterministic,
    incoming: filterSemanticResultsForMerge({
      semanticEvaluations,
      deterministicEvaluations: deterministic,
    }),
  });

  return {
    semanticEvaluations,
    mergedEvaluations: recoverLearnerActions(
      rubric.caseId, candidateCriteria, normalizedInput.messages,
      mergeResult.evaluations, evaluatedAt,
    ),
    rejected: [...rejected, ...mergeResult.rejected],
    requestedCriterionIds: candidateCriteria.map((criterion) => criterion.id),
  };
}

export function getSemanticFacultyCriteria({
  criteria,
  deterministicEvaluations,
}: {
  criteria: FacultyRubricCriterion[];
  deterministicEvaluations: FacultyCriterionEvaluation[];
}) {
  const resolvedDeterministicIds = new Set(
    deterministicEvaluations
      .filter(
        (evaluation) =>
          evaluation.evaluationMethod === "case-state" ||
          evaluation.status === "met",
      )
      .map((evaluation) => evaluation.criterionId),
  );

  return criteria.filter((criterion) => {
    if (!semanticEvaluationModes.has(criterion.evaluationMode)) {
      return false;
    }

    if (criterion.expectation !== "required") {
      return false;
    }

    if (resolvedDeterministicIds.has(criterion.id)) {
      return false;
    }

    return !isExplicitlyDeferredCriterion(criterion);
  });
}

export function getSemanticFacultyEvaluationCoverageReport() {
  return facultyRubrics.map((rubric) => {
    const deterministicEvaluations = evaluateDeterministicFacultyCriteria({
      caseId: rubric.caseId,
      messages: [],
      events: [],
      coveredChecklistItems: [],
    });
    const semanticCriteria = getSemanticFacultyCriteria({
      criteria: rubric.criteria,
      deterministicEvaluations,
    });
    const unsupportedCriteria = rubric.criteria.filter(
      (criterion) =>
        criterion.expectation === "required" &&
        !semanticCriteria.some((semantic) => semantic.id === criterion.id) &&
        !deterministicEvaluations.some(
          (evaluation) => evaluation.criterionId === criterion.id,
        ),
    );

    return {
      caseId: rubric.caseId,
      deterministicCriteria: deterministicEvaluations.length,
      caseStateCriteria: deterministicEvaluations.filter(
        (evaluation) => evaluation.evaluationMethod === "case-state",
      ).length,
      neutralCriteria: rubric.criteria.filter(
        (criterion) => criterion.expectation === "neutral",
      ).length,
      semanticCriteria: semanticCriteria.length,
      unsupportedCriteria: unsupportedCriteria.map((criterion) => criterion.id),
    };
  });
}

export { buildFacultyConversationExchanges };

function convertAiResultToFacultyEvaluation({
  caseId,
  aiResult,
  messages,
  evaluatedAt,
}: {
  caseId: string;
  aiResult: AiFacultyCriterionEvaluation;
  messages: FacultyEvaluationMessage[];
  evaluatedAt: string;
}): FacultyCriterionEvaluation {
  return {
    caseId,
    criterionId: aiResult.criterionId,
    status: aiResult.status,
    confidence: aiResult.confidence,
    evidence: buildSemanticEvidence(aiResult, messages),
    rationale: aiResult.rationale,
    evaluationMethod: "ai-semantic",
    evaluatedAt,
  };
}

function buildSemanticEvidence(
  aiResult: AiFacultyCriterionEvaluation,
  messages: FacultyEvaluationMessage[],
): FacultyEvaluationEvidence[] {
  const messagesById = new Map(messages.map((message) => [message.id, message]));
  const evidence: FacultyEvaluationEvidence[] = [];

  for (const messageId of aiResult.learnerEvidenceMessageIds) {
    const message = messagesById.get(messageId);
    evidence.push({
      source: "student-message",
      messageId,
      excerpt: selectExcerptForMessage(message, aiResult.evidenceExcerpts),
    });
  }

  for (const messageId of aiResult.contextualPatientMessageIds) {
    const message = messagesById.get(messageId);
    evidence.push({
      source: "patient-response",
      messageId,
      excerpt: selectExcerptForMessage(message, aiResult.evidenceExcerpts),
    });
  }

  return deduplicateEvidence(evidence);
}

function selectExcerptForMessage(
  message: FacultyEvaluationMessage | undefined,
  excerpts: string[],
) {
  if (!message) {
    return undefined;
  }

  return (
    excerpts.find((excerpt) => message.content.includes(excerpt)) ??
    message.content
  );
}

function filterSemanticResultsForMerge({
  semanticEvaluations,
  deterministicEvaluations,
}: {
  semanticEvaluations: FacultyCriterionEvaluation[];
  deterministicEvaluations: FacultyCriterionEvaluation[];
}) {
  const authoritativeDeterministicIds = new Set(
    deterministicEvaluations
      .filter(
        (evaluation) =>
          evaluation.evaluationMethod === "case-state" ||
          evaluation.status === "met",
      )
      .map((evaluation) => evaluation.criterionId),
  );

  return semanticEvaluations.filter(
    (evaluation) => !authoritativeDeterministicIds.has(evaluation.criterionId),
  );
}

function chunkCriteria(criteria: FacultyRubricCriterion[], size: number) {
  const chunks: FacultyRubricCriterion[][] = [];
  const safeSize = Math.max(1, size);

  for (let index = 0; index < criteria.length; index += safeSize) {
    chunks.push(criteria.slice(index, index + safeSize));
  }

  return chunks;
}

function deduplicateEvidence(
  evidence: FacultyEvaluationEvidence[],
): FacultyEvaluationEvidence[] {
  const seen = new Set<string>();

  return evidence.filter((item) => {
    const key = [
      item.source,
      item.messageId ?? "",
      item.eventId ?? "",
      item.excerpt ?? "",
    ].join("|");

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
}

function getDefaultSemanticTextGenerator(): FacultySemanticEvaluationModel {
  const provider = getAIProvider();

  return (input) => provider.generateText(input);
}

function isExplicitlyDeferredCriterion(criterion: FacultyRubricCriterion) {
  return /faculty should confirm|clarification needed|pending scoring calibration/i.test(
    criterion.facultyNotes ?? "",
  );
}

function getFacultyRubric(caseId: string) {
  return facultyRubrics.find((rubric) => rubric.caseId === caseId);
}
