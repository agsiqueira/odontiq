import type { ConversationMessage } from "./conversationEngine";

type Line = Pick<ConversationMessage, "role" | "text">;
export type MentorNote = {
  point: string;
  transcriptEvidence: string | null;
  exampleQuestion?: string;
};

export type ReviewExchange = {
  index: number;
  student: string;
  patient: string;
  highlight: { role: Line["role"]; start: number; end: number };
  coaching: string;
  example: string;
};

// A model can nominate a passage, never supply either line of the exchange.
export function pairAt(history: readonly Line[], index: number) {
  if (!Number.isInteger(index) || index < 0) return null;
  const a = history[index];
  const b = history[index + 1];
  if (a?.role !== "student" || b?.role !== "patient" || !a.text.trim() || !b.text.trim()) return null;
  return { index, student: a.text, patient: b.text };
}

function locate(history: readonly Line[], value: string | null) {
  const quote = value?.trim();
  if (!quote || quote.length < 6 || quote.length > 280 || !/\S+\s+\S+/.test(quote)) return null;
  let found: Pick<ReviewExchange, "highlight" | "student" | "patient" | "index"> | null = null;
  // Reject partial words, repeated phrases and unpaired greetings. Preserve the
  // original text and offsets, even when the model varies casing or whitespace.
  const escaped = quote.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const pattern = new RegExp("(?<![\\p{L}\\p{N}])" + escaped + "(?![\\p{L}\\p{N}])", "giu");
  for (const [i, line] of history.entries()) {
    for (const match of line.text.matchAll(pattern)) {
      if (found) return null;
      const pair = pairAt(history, line.role === "student" ? i : i - 1);
      if (!pair) return null;
      found = { ...pair, highlight: { role: line.role, start: match.index, end: match.index + match[0].length } };
    }
  }
  return found;
}

export function verifiedNotes(history: readonly Line[], notes: MentorNote[]) {
  const used = new Set<number>();
  return notes.flatMap(note => {
    const match = locate(history, note.transcriptEvidence);
    if (!match || used.has(match.index)) return [];
    used.add(match.index);
    const { role, start, end } = match.highlight;
    return [{ ...note, transcriptEvidence: match[role].slice(start, end) }];
  }).slice(0, 3);
}

// Only show a fallback when the feedback and an actual exchange share a
// specific topic. An absent finding or an exam event cannot stand in for dialogue.
const topics = [
  [/\b(swelling|swollen|puffy)\b/i, "How would you clarify the timing of the swelling?", "When did you first notice the swelling, and how has it changed?"],
  [/\b(breathing|breathe|swallow|swallowing)\b/i, "How could you clarify what the patient is experiencing right now?", "Have you had any trouble breathing or swallowing?"],
  [/\b(allergies|allergic|allergy|reaction)\b/i, "How could you clarify the patient’s allergy history?", "Have you ever had a reaction to a medicine?"],
  [/\b(medications?|medicines?|prescriptions?)\b/i, "How would you check what the patient takes regularly?", "What medicines do you take, including over-the-counter ones?"],
  [/\b(transportation|travel|ride to|ride there)\b/i, "How could you explore practical barriers to the next visit?", "How would you get to the appointment?"],
  [/\b(uninsured|insurance|afford|costs?|pay for)\b/i, "What could help you understand the patient’s options for care?", "What concerns do you have about paying for care?"],
  [/\b(pain|hurts?|toothache|aching|throbbing)\b/i, "How could you learn more about the pattern of pain?", "What makes the pain better or worse?"],
] as const;

export function buildReview(history: readonly Line[], debrief: {
  evidenceNotes: MentorNote[];
  missedOrIncompleteAreas: string[];
  improvementSuggestions: string[];
}) {
  const review: ReviewExchange[] = [];
  for (const note of debrief.evidenceNotes) {
    const match = locate(history, note.transcriptEvidence);
    if (!match || review.some(item => item.index === match.index)) continue;
    const topic = topics.find(([pattern]) => pattern.test(note.transcriptEvidence ?? ""));
    // Keep coaching distinct from quoted evidence. Don't pass through model
    // claims about what either speaker said as if they were verbatim dialogue.
    const prompt = note.point.trim();
    const example = note.exampleQuestion?.trim();
    const coaching = /^(how|what|when|which|why|could|where|would)\b[^"“”\n]{5,200}\?$/i.test(prompt)
      ? prompt : topic?.[1];
    const question = example && /^[^"“”\n]{6,170}\?$/.test(example) ? example : topic?.[2];
    if (!coaching || !question) continue;
    review.push({ ...match, coaching, example: question });
    if (review.length === 3) break;
  }
  if (review.length) return review;
  for (const priority of [...debrief.missedOrIncompleteAreas, ...debrief.improvementSuggestions]) {
    for (const [pattern, coaching, example] of topics) {
      if (!pattern.test(priority)) continue;
      for (let i = 0; i < history.length - 1; i++) {
        const pair = pairAt(history, i);
        if (!pair) continue;
        for (const role of ["patient", "student"] as const) {
          const match = pair[role].match(pattern);
          if (match && match.index !== undefined) {
            return [{ ...pair, coaching, example, highlight: {
              role, start: match.index, end: match.index + match[0].length,
            } }];
          }
        }
      }
    }
  }
  return review;
}
