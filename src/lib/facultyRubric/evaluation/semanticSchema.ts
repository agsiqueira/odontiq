import type {
  FacultyCriterionEvaluationValidationIssue,
  FacultyEvaluationMessage,
} from "./types";

export type AiFacultyCriterionEvaluation = {
  criterionId: string;
  status: "met" | "not-met" | "uncertain";
  confidence: number;
  learnerEvidenceMessageIds: string[];
  contextualPatientMessageIds: string[];
  evidenceExcerpts: string[];
  rationale: string;
};

export type AiFacultyCriterionEvaluationParseResult =
  | {
      success: true;
      invalidField?: InvalidField;
      results: AiFacultyCriterionEvaluation[];
      issues: FacultyCriterionEvaluationValidationIssue[];
    }
  | {
      success: false;
      formatError: "empty" | "invalid-json" | "top-level-array" | "missing-results-array";
      issues: FacultyCriterionEvaluationValidationIssue[];
    };

type AiResponseShape = { results: unknown[] };

const validStatuses = new Set(["met", "not-met", "uncertain"]);

export function parseAndValidateAiFacultyEvaluationResponse({
  text,
  requestedCriterionIds,
  messages,
  compact = false,
}: {
  text: string;
  compact?: boolean;
  requestedCriterionIds: string[];
  messages: FacultyEvaluationMessage[];
}): AiFacultyCriterionEvaluationParseResult {
  const decoded = parseJsonObject(text);
  // Some providers return the results list directly. Normalize only a
  // complete, nonempty list on the compact path. Keep the same per-item
  // validation and fail the whole batch on any issue.
  const parsed = compact && Array.isArray(decoded) && decoded.length > 0
    ? { results: decoded } : decoded;
  const issues: FacultyCriterionEvaluationValidationIssue[] = [];

  if (!isAiResponseShape(parsed)) {
    return {
      success: false,
      formatError: !text.trim() ? "empty"
        : parsed === undefined ? "invalid-json"
        : Array.isArray(parsed) ? "top-level-array"
        : "missing-results-array",
      issues: [
        {
          code: "invalid-ai-response-shape",
          message:
            "Semantic faculty rubric response must be JSON with a results array.",
        },
      ],
    };
  }

  const requestedIds = new Set(requestedCriterionIds);
  const resultIds = new Set<string>();
  const results: AiFacultyCriterionEvaluation[] = [];
  let invalidField: InvalidField | undefined;

  const speakers = new Map(messages.map(m => [m.id, m.role]));
  for (const item of parsed.results) {
    let candidate = item;
    if (compact && isRecord(item) && "citations" in item) {
      // Never mix a second set of evidence fields into a compact claim.
      // Resolve speakers from this exact request before restoring source IDs.
      const ids = item.citations;
      if (!Array.isArray(ids) || !ids.every(id => typeof id === "string") ||
          "learnerEvidenceMessageIds" in item || "contextualPatientMessageIds" in item ||
          "evidenceExcerpts" in item) {
        invalidField ??= "citations";
        issues.push({ code: "invalid-ai-result-shape", message: "Invalid compact citation array." });
        continue;
      }
      if (ids.some(id => !["student", "patient"].includes(speakers.get(id) ?? ""))) {
        issues.push({ code: "invalid-ai-message-id", message: "The cited message was not in this transcript." });
        continue;
      }
      const bySpeaker = (role: string) => [...new Set(ids.filter(id => speakers.get(id) === role))];
      candidate = {
        criterionId: item.criterionId, status: item.status, confidence: item.confidence,
        learnerEvidenceMessageIds: bySpeaker("student"),
        contextualPatientMessageIds: bySpeaker("patient"),
        evidenceExcerpts: [], rationale: item.rationale,
      };
    }
    const badField = invalidResultField(candidate);
    if (badField) {
      invalidField ??= badField;
      issues.push({
        code: "invalid-ai-result-shape",
        message: "A semantic faculty result was malformed and was ignored.",
      });
      continue;
    }
    const result = candidate as AiFacultyCriterionEvaluation;
    if (!requestedIds.has(result.criterionId)) {
      issues.push({
        code: "unknown-ai-criterion-id",
        message: `${result.criterionId} was not requested for semantic evaluation.`,
        criterionId: result.criterionId,
      });
      continue;
    }

    if (resultIds.has(result.criterionId)) {
      issues.push({
        code: "duplicate-ai-criterion-id",
        message: `${result.criterionId} appears more than once in the AI response.`,
        criterionId: result.criterionId,
      });
      continue;
    }
    resultIds.add(result.criterionId);

    if (!validStatuses.has(result.status)) {
      issues.push({
        code: "invalid-ai-status",
        message: `${result.criterionId} has an invalid status.`,
        criterionId: result.criterionId,
      });
    }

    if (
      typeof result.confidence !== "number" ||
      Number.isNaN(result.confidence) ||
      result.confidence < 0 ||
      result.confidence > 1
    ) {
      issues.push({
        code: "invalid-ai-confidence",
        message: `${result.criterionId} confidence must be between 0 and 1.`,
        criterionId: result.criterionId,
      });
    }

    if (!result.rationale.trim()) {
      issues.push({
        code: "missing-ai-rationale",
        message: `${result.criterionId} is missing rationale.`,
        criterionId: result.criterionId,
      });
    }

    validateMessageIds({
      criterionId: result.criterionId,
      field: "learnerEvidenceMessageIds",
      ids: result.learnerEvidenceMessageIds,
      messages,
      expectedRole: "student",
      issues,
    });
    validateMessageIds({
      criterionId: result.criterionId,
      field: "contextualPatientMessageIds",
      ids: result.contextualPatientMessageIds,
      messages,
      expectedRole: "patient",
      issues,
    });
    validateEvidenceExcerpts({
      criterionId: result.criterionId,
      excerpts: result.evidenceExcerpts,
      messages,
      issues,
    });
    const resultIssueCount = issues.length;
    if (
      validStatuses.has(result.status) &&
      typeof result.confidence === "number" &&
      result.confidence >= 0 &&
      result.confidence <= 1 &&
      result.rationale.trim() &&
      !issues.slice(0, resultIssueCount).some(
        (issue) => issue.criterionId === result.criterionId,
      )
    ) {
      results.push(result);
    }
  }

  return {
    success: true,
    ...(invalidField ? { invalidField } : {}),
    results,
    issues,
  };
}

function validateMessageIds({
  criterionId,
  field,
  ids,
  messages,
  expectedRole,
  issues,
}: {
  criterionId: string;
  field: string;
  ids: string[];
  messages: FacultyEvaluationMessage[];
  expectedRole: "student" | "patient";
  issues: FacultyCriterionEvaluationValidationIssue[];
}) {
  const matchingMessages = new Map(
    messages
      .filter((message) => message.role === expectedRole)
      .map((message) => [message.id, message]),
  );

  for (const id of ids) {
    if (!matchingMessages.has(id)) {
      issues.push({
        code: "invalid-ai-message-id",
        message: `${criterionId} references invalid ${field} value ${id}.`,
        criterionId,
      });
    }
  }
}

function validateEvidenceExcerpts({
  criterionId,
  excerpts,
  messages,
  issues,
}: {
  criterionId: string;
  excerpts: string[];
  messages: FacultyEvaluationMessage[];
  issues: FacultyCriterionEvaluationValidationIssue[];
}) {
  const suppliedText = messages.map((message) => message.content).join("\n");

  for (const excerpt of excerpts) {
    if (!excerpt.trim() || !suppliedText.includes(excerpt)) {
      issues.push({
        code: "invented-ai-evidence-excerpt",
        message: `${criterionId} includes an excerpt that was not supplied.`,
        criterionId,
      });
    }
  }
}

function parseJsonObject(text: string): unknown {
  try {
    // A provider may wrap one complete JSON block in a short preamble.
    // Never salvage fragments, choose between objects, or invent results.
    const wrapped = /^[^\x60{}\[\]]{0,256}\x60{3}(?:json)?\s*(\{[\s\S]*\})\s*\x60{3}[^\x60{}\[\]]{0,256}$/i.exec(text);
    return JSON.parse(wrapped?.[1] ?? text.trim());
  } catch {
    return undefined;
  }
}

function isAiResponseShape(value: unknown): value is AiResponseShape {
  if (!isRecord(value) || !Array.isArray(value.results)) {
    return false;
  }

  return true;
}

// Only a fixed schema key may reach the next correction prompt or logs.
// Never pass through model output, arbitrary property names or transcript IDs.
type InvalidField = keyof AiFacultyCriterionEvaluation | "item" | "citations";
function invalidResultField(value: unknown): InvalidField | undefined {
  if (!isRecord(value)) return "item";
  for (const key of ["criterionId", "status", "rationale"] as const) {
    if (typeof value[key] !== "string") return key;
  }
  if (typeof value.confidence !== "number") return "confidence";
  for (const key of ["learnerEvidenceMessageIds", "contextualPatientMessageIds", "evidenceExcerpts"] as const) {
    if (!Array.isArray(value[key]) || !value[key].every(item => typeof item === "string")) return key;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
