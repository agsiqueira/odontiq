"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import type { MentorNote } from "@/lib/mentorReview";

export type DebriefOutput = {
  summary: string;
  openingMessage?: string;
  strengths: string[];
  missedOrIncompleteAreas: string[];
  improvementSuggestions: string[];
  evidenceNotes: MentorNote[];
  cautionFlags: string[];
};
export type MentorChatMessage = {
  id: string;
  role: "student" | "mentor";
  text: string;
  reviewIndex?: number;
};

type Session = {
  savedAt: string;
  debrief: DebriefOutput;
  messages: MentorChatMessage[];
  cursor: number | null;
  example: boolean;
  draft: string;
};

// Mounted inside the signed-in user's keyed boundary. Keep coaching in memory
// across client-side navigation, never in unscoped storage or grading records.
const Sessions = createContext<Map<string, Session> | null>(null);
export function MentorSessions({ children }: { children: ReactNode }) {
  const [sessions] = useState(() => new Map<string, Session>());
  return <Sessions.Provider value={sessions}>{children}</Sessions.Provider>;
}
export function useMentorSessions() {
  return useContext(Sessions);
}
