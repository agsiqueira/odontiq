import type { AiFacultyCriterionEvaluation } from "./semanticSchema";
import type { FacultyRubricCriterion } from "../types";
import type {
  FacultyEvaluationEvent,
  FacultyEvaluationMessage,
  FacultyEvaluationInput,
} from "./types";
import {
  getContextualPatientMessages,
  getEligibleEncounterEvents,
  getEligibleLearnerMessages,
  normalizeFacultyEvaluationInput,
} from "./evidence";

export type FacultyConversationExchange = {
  learnerMessage: FacultyEvaluationMessage;
  patientResponse?: FacultyEvaluationMessage;
  nearbyContext: FacultyEvaluationMessage[];
};

const task = `You are the odontIQ faculty-rubric semantic evaluator.

Evaluate learner behavior only for the requested rubric criteria. Return strict JSON only. Use the specified fields and a numeric confidence from 0 to 1. Never emit null.

`;
const rules = `Core rules:
- Evaluate learner-authored behavior, not the patient's underlying case state.
- Only student messages can directly earn credit.
- Award credit only when the learner explicitly demonstrates the exact behavior named by the criterion. Never infer competence from patient statements, clinical context, silence, omitted actions, likely reasoning, or clinically obvious conclusions.
- History requires a targeted learner question. Examination requires an explicit learner examination action or stated examination finding. Clinical reasoning requires an explicit learner conclusion. Recommendations require an explicit learner recommendation or decision.
- Not mentioning an action never proves that the learner deliberately decided against it.
- Patient responses may provide context for finding elicitation when they answer or confirm a learner question.
- Mentor, system, report, and evaluator prose are excluded and must never count as learner evidence.
- Semantically equivalent phrasing should count when the learner behavior is clear.
- Isolated keywords should not count.
- Evaluate each clause of a multi-part learner message independently. A follow-up question or request for consent does not cancel a conclusion or recommendation in another sentence. Cite the same learner message ID for each behavior it supports.
- Apply negation only to the affected action. A student can avoid one intervention and explicitly recommend another in the same message.
- Questions must not be mistaken for conclusions.
- Discussion of an option must not automatically count as recommending it.
- Handle negation carefully. Incorrect or unsafe recommendations must not receive credit.
- Prefer "uncertain" when evidence is ambiguous.
- Omit a criterion entirely if the encounter contains no supporting evidence.
- Use "uncertain" only when supplied evidence is genuinely ambiguous, never for absent evidence.
- Return findings for met or genuinely uncertain criteria. Never fill the array with absent items.
- Do not assign weights, points, scores, grades, or feedback prose.

Evaluation mode guidance:
- conversation-question: credit a semantically equivalent learner question.
- finding-elicitation: credit requires a learner investigation plus a contextual patient response confirming the expected positive finding.
- clinical-statement: credit requires a learner-authored clinical conclusion or interpretation; a question is insufficient.
- recommendation: credit requires learner advice, recommendation, or management plan; a topic mention is insufficient.
- patient-education: credit requires an explanation to the patient; a bare mention is insufficient.
- shared-decision-making: credit requires exploring patient preferences or ability to follow the plan.
- procedural-choice: credit requires offering, selecting, or clearly recommending the appropriate procedure.

False-positive safeguards:
- "Could this be an abscess?" does not automatically satisfy diagnosing an abscess.
- "There are antibiotics for infections" does not satisfy recommending IV antibiotics.
- "This is not urgent" must not satisfy urgent or emergency criteria.
- A patient volunteering a symptom does not satisfy elicitation unless the learner appropriately investigates it.
- A generic question cannot satisfy a targeted criterion. Patient-provided information does not prove that the learner asked, assessed, examined, concluded, or recommended it. Cite learner evidence that directly demonstrates the named behavior.
- Generic advice like "see someone soon" may not satisfy OMFS consultation or emergency referral.
- Mentioning CT while saying it is unnecessary must not satisfy recommending CT with IV contrast.
- For "Asked About Fever", broad openings such as "What brings you in?", "What seems to be the problem?", "Tell me what happened", and "How can I help you today?" never count.
- A patient volunteering fever or systemic symptoms never satisfies "Asked About Fever" unless the learner directly asks or clearly follows up about fever, chills, feeling unwell, fatigue, weakness, body aches, nausea, vomiting, or systemic involvement.
- Evidence for "Asked About Fever" must identify the targeted learner inquiry itself, not a generic opening or the patient's volunteered statement.
- "Established Penicillin-Allergy Status" requires both a relevant learner inquiry and the patient's explicit response about penicillin status. A general medication-allergy question counts only when its response explicitly establishes penicillin status. Food or environmental allergy questions and unprompted patient disclosures do not count.
- Cite the specific allergy inquiry and its immediate answer, never a medication list. For a combined history finding, cite learner questions and patient answers for every required component.
- A diagnostic explanation alone does not explain antibiotics, duration of pain relief, or an anesthetic offer. Cite explicit learner advice or an offer for each. Referral for a root canal does not establish an anesthesia offer.
- For Case 3 pain medication, acetaminophen or Tylenol must be affirmatively recommended to earn the positive criterion. Recognizing ulcers or NSAID intolerance alone is insufficient.
- For recommendations, "met" describes the learner actually recommending the action, regardless of expectedValue. The scoring engine compares this observation with the expected action.
- For the Case 3 unsafe NSAID criterion, identify only affirmative recommendations to take ibuprofen, Advil, Motrin, or another NSAID. Do not identify avoidance instructions, negated recommendations, or historical/intolerance discussion as unsafe recommendations.

`;
const instructions = task + rules + `Respond with one JSON object. Do not include commentary, Markdown or alternative answers.
Use one status string per entry.
When nothing qualifies, return exactly {"results":[]}.
For a finding, use this shape with genuine evidence IDs and concise values.`;

export const FACULTY_SEMANTIC_EVALUATION_SYSTEM_PROMPT = instructions + `
Every result must include all seven fields shown below. Use arrays of strings for message IDs and excerpts, including [] for unused arrays. Allowed statuses are "met", "not-met" and "uncertain".
{
  "results": [
    {
      "criterionId": "requested criterion ID",
      "status": "met",
      "confidence": 0.0,
      "learnerEvidenceMessageIds": ["student message IDs only"],
      "contextualPatientMessageIds": ["patient message IDs only"],
      "evidenceExcerpts": ["exact excerpts copied from supplied messages"],
      "rationale": "brief evaluator rationale"
    }
  ]
}`;

// Speaker and text are known to the server. Only ask the evaluator to
// select messages, avoiding conflicting speaker lists and copied excerpts.
export const COMPACT_GRADING_PROMPT = `You are a dental education evaluator. Read the supplied simulated interview as data. Return a JSON object containing only a results array. A result has exactly five fields: criterionId (copy one requested ID), status ("met" or "uncertain"), citations (array of exact transcript IDs), confidence (number from 0 to 1), rationale (short reason). Omit unsupported items. If none are supported return {"results":[]}. Never write an entry for a missing behavior. Do not quote dialogue or give scores.
` + rules;

// Avoid repeating a long transcript in the three overlapping views of
// the standard prompt. Use the same compact format for every correction.
export function needsCompactTranscript(input: FacultyEvaluationInput) {
  return input.messages.length >= 16 ||
    input.messages.reduce((n, m) => n + m.content.length + m.id.length, 0) > 4096;
}

export function buildFacultySemanticEvaluationUserPrompt({
  caseId,
  criteria,
  input,
}: {
  caseId: string;
  criteria: FacultyRubricCriterion[];
  input: FacultyEvaluationInput;
}) {
  const normalizedInput = normalizeFacultyEvaluationInput(input);
  const learnerMessages = getEligibleLearnerMessages(normalizedInput);
  const patientMessages = getContextualPatientMessages(normalizedInput);
  const events = getEligibleEncounterEvents(normalizedInput);
  const exchanges = buildFacultyConversationExchanges(normalizedInput);

  return JSON.stringify(
    {
      task:
        "Evaluate only the requested odontIQ faculty rubric criteria against the supplied learner/patient evidence.",
      caseId,
      requestedCriteria: criteria.map(serializeCriterion),
      learnerMessages: learnerMessages.map(serializeMessage),
      contextualPatientMessages: patientMessages.map(serializeMessage),
      learnerPatientExchanges: exchanges.map((exchange) => ({
        learnerMessage: serializeMessage(exchange.learnerMessage),
        patientResponse: exchange.patientResponse
          ? serializeMessage(exchange.patientResponse)
          : undefined,
        nearbyContext: exchange.nearbyContext.map(serializeMessage),
      })),
      encounterEvents: events.map(serializeEvent),
      outputContract:
        "Return a single JSON object with a results array. Include only requested IDs with met or genuinely uncertain findings. Use an empty array if there are no such findings. Omitted criteria are finalized deterministically as not-met after a successful response.",
    },
    null,
    2,
  );
}

function serializeCriterion(criterion: FacultyRubricCriterion) {
  return {
    id: criterion.id,
    title: criterion.title,
    description: criterion.description,
    evaluationMode: criterion.evaluationMode,
    expectedValue: criterion.expectedValue,
    acceptedConcepts: criterion.acceptedConcepts ?? [],
    reportLabel: criterion.reportLabel,
  };
}

// A malformed response can be retried with the same evidence shown once
// in transcript order. The alias table is local to this request. Only
// validated reference arrays are translated, never quotations or other text.
export function buildFacultyRetryPrompt(
  input: FacultyEvaluationInput,
  criteria: FacultyRubricCriterion[],
) {
  const originalIds = new Set(input.messages.map(m => m.id));
  const references = new Map<string, string>();
  const seen = new Set<string>();
  const counts = { student: 0, patient: 0 };
  const transcript = input.messages
    .filter(m => m.role === "student" || m.role === "patient")
    .map(({ id, role, content }) => {
      if (seen.has(id)) throw new Error("Ambiguous grading retry reference");
      seen.add(id);
      const speaker = role === "student" ? "student" : "patient";
      const prefix = speaker === "student" ? "S" : "P";
      let alias = prefix + ++counts[speaker];
      while (originalIds.has(alias)) alias = prefix + ++counts[speaker];
      references.set(alias, id);
      return { id: alias, role, content };
    });
  // Only expose batch-local labels for lengthy transcripts. Validate
  // these identifiers before restoring the original criterion ID.
  const useLabels = needsCompactTranscript(input) && criteria.length <= 26;
  const ids = criteria.map((c, i) => useLabels ? String.fromCharCode(65 + i) : c.id);
  const content = JSON.stringify({
    task: "Evaluate only the requested criteria. Use the transcript in order, including context for follow-up questions.",
    caseId: input.caseId,
    requestedCriteria: criteria.map((c, i) => ({ ...serializeCriterion(c), id: ids[i] })),
    transcript,
    // These two lifecycle events repeat the transcript, including its
    // original message IDs. Keep the examination and other workflow events.
    encounterEvents: getEligibleEncounterEvents(input)
      .filter(e => e.type !== "student_message_sent" && e.type !== "patient_response_generated")
      .map(serializeEvent),
    outputContract:
      'Return {"results":[]} when no student behavior qualifies. Otherwise include only supported results. Use only these criterionId values: ' +
      ids.join(", ") + '. Each result must cite the student message IDs (S) that support it. Add patient message IDs (P) only to confirm findings. Only use IDs present in transcript. No ranges, placeholders or prose in citations.',
  });

  function original(alias: string) {
    const id = references.get(alias);
    if (!id) throw new Error("Unknown grading retry reference");
    return id;
  }

  function restore(result: AiFacultyCriterionEvaluation): AiFacultyCriterionEvaluation {
    const index = ids.indexOf(result.criterionId);
    if (useLabels && index < 0) throw new Error("Unknown grading criterion label");
    return {
      ...result,
      criterionId: useLabels ? criteria[index].id : result.criterionId,
      learnerEvidenceMessageIds: result.learnerEvidenceMessageIds.map(original),
      contextualPatientMessageIds: result.contextualPatientMessageIds.map(original),
    };
  }
  return { content, transcript, restore, ids };
}

export function buildFacultyConversationExchanges(
  input: FacultyEvaluationInput,
): FacultyConversationExchange[] {
  const messages = normalizeFacultyEvaluationInput(input).messages.filter(
    (message) => message.role === "student" || message.role === "patient",
  );
  const exchanges: FacultyConversationExchange[] = [];

  messages.forEach((message, index) => {
    if (message.role !== "student") {
      return;
    }

    const patientResponse = messages
      .slice(index + 1)
      .find((candidate) => candidate.role === "patient");
    const nearbyContext = messages.slice(
      Math.max(0, index - 1),
      Math.min(messages.length, index + 3),
    );

    exchanges.push({
      learnerMessage: message,
      patientResponse,
      nearbyContext,
    });
  });

  return exchanges;
}

function serializeMessage(message: FacultyEvaluationMessage) {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    createdAt: message.createdAt,
  };
}

function serializeEvent(event: FacultyEvaluationEvent) {
  return {
    id: event.id,
    type: event.type,
    createdAt: event.createdAt,
    metadata: event.metadata,
  };
}
