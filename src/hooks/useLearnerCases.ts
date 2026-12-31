"use client";

import { useEffect, useState } from "react";

import type { AttemptSummary, CaseProgress } from "@/lib/caseProgress";
import { cachedAttemptStatus } from "@/lib/homeProgression";
import { readCompletedEncounterStore, readEncounterSnapshots } from "@/lib/localEncounter";
import { buildPatientCardPresentation, type Patient, type PatientCardPresentation } from "@/lib/patientCardPresentation";

type Dashboard = { cards: PatientCardPresentation[]; cached: boolean };

function validAttempt(attempt: AttemptSummary) {
  return attempt && typeof attempt.attemptId === "string" && attempt.attemptId.trim() &&
    (attempt.date === null || typeof attempt.date === "string") &&
    ["preparing", "interrupted", "passed", "not-passed"].includes(attempt.status);
}

function serverCards(patients: Patient[], rows: CaseProgress[]) {
  if (!Array.isArray(rows)) throw new Error("Missing case progress");
  return patients.map(patient => {
    const row = rows.find(item => item.caseId === patient.caseId);
    if (!row || !(row.activeAt === null || typeof row.activeAt === "string") ||
        !Array.isArray(row.attempts) || !row.attempts.every(validAttempt)) {
      throw new Error("Invalid case progress");
    }
    return buildPatientCardPresentation(patient, row);
  });
}

function cachedCards(patients: Patient[]) {
  const snapshots = readEncounterSnapshots();
  const completed = readCompletedEncounterStore();
  return patients.map(patient => {
    const snapshot = snapshots[patient.caseId];
    return buildPatientCardPresentation(patient, {
      caseId: patient.caseId,
      activeAt: snapshot?.metadata.updatedAt ?? snapshot?.savedAt ?? null,
      attempts: (completed[patient.caseId] ?? []).map(attempt => ({
        attemptId: attempt.attemptId,
        date: attempt.metadata?.completedAt ?? attempt.savedAt,
        status: cachedAttemptStatus(attempt),
      })),
    });
  });
}

export function useLearnerCases(patients: Patient[]) {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const response = await fetch("/api/home/progression", { signal, cache: "no-store" });
        if (!response.ok) throw new Error("Progress unavailable");
        const cards = serverCards(patients, (await response.json()).caseProgress);
        if (!signal.aborted) setDashboard({ cards, cached: false });
      } catch {
        if (signal.aborted) return;
        let cards: PatientCardPresentation[] = [];
        try {
          const saved = cachedCards(patients);
          if (saved.some(card => card.activeAt || card.attempts.length)) cards = saved;
        } catch {
          // Storage may be unavailable. Never show a fabricated zero on error.
        }
        setDashboard(previous => ({ cards: previous?.cards.length ? previous.cards : cards, cached: true }));
      }
    }
    void load();
    const refresh = () => setVersion(value => value + 1);
    const onVisible = () => { if (!document.hidden) refresh(); };
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [patients, version]);

  return { dashboard, refresh: () => setVersion(value => value + 1) };
}
