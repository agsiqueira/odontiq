"use client";

import { useAuth } from "@clerk/nextjs";
import type { ReactNode } from "react";

import { setLocalEncounterUserScope } from "@/lib/localEncounter";
import { MentorSessions } from "@/components/MentorSessions";
import { LearnerPreferencesProvider } from "@/hooks/useLearnerPreferences";

export function LocalEncounterStorageScope({
  children,
}: {
  children: ReactNode;
}) {
  const { isLoaded, userId } = useAuth();

  if (!isLoaded) return null;
  setLocalEncounterUserScope(userId ?? null);
  return (
    <LearnerPreferencesProvider key={userId} userId={userId ?? null}>
      <MentorSessions>{children}</MentorSessions>
    </LearnerPreferencesProvider>
  );
}
