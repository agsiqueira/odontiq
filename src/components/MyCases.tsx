"use client";

import { useState } from "react";
import { flushSync } from "react-dom";

import { ExpandedPatient, PatientProfileCard } from "@/components/PatientProfileCard";
import { useLearnerCases } from "@/hooks/useLearnerCases";
import type { Patient } from "@/lib/patientCardPresentation";
import { cn } from "@/lib/utils";

export function MyCases({ patients, initialCase }: { patients: Patient[]; initialCase?: string }) {
  const { dashboard, refresh } = useLearnerCases(patients);
  // Undefined follows the requested or active case. Null means explicitly collapsed.
  const [selection, setSelection] = useState<string | null>();
  const cards = dashboard?.cards ?? [];
  const passed = cards.filter(card => card.passed).length;
  const active = cards.filter(card => card.activeAt)
    .sort((a, b) => Date.parse(b.activeAt!) - Date.parse(a.activeAt!))[0];
  const preferred = cards.find(card => card.caseId === initialCase) ?? active;
  const expanded = selection === undefined ? preferred : cards.find(card => card.caseId === selection);
  const compact = cards.filter(card => card !== expanded);

  function select(next: string | null) {
    const target = next ? "case-collapse" : `open-${expanded?.caseId}`;
    flushSync(() => setSelection(next));
    const button = document.getElementById(target);
    button?.focus({ preventScroll: true });
    if (next) {
      const panel = document.getElementById("selected-case");
      if (panel && panel.getBoundingClientRect().top < 0) {
        panel.scrollIntoView({ block: "start" });
      }
    } else {
      button?.scrollIntoView({ block: "nearest" });
    }
  }

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">My Cases</h1>
        {cards.length > 0 && (
          <div className="w-40 text-left text-sm min-[360px]:text-right font-semibold sm:w-60 sm:text-base" role="status">
            {passed} of {cards.length} cases passed
            <div className="mt-2 flex gap-1.5" aria-hidden="true">
              {cards.map((card, index) => (
                <span key={card.caseId} className={cn("h-2 flex-1 rounded-full",
                  index < passed ? "bg-emerald-600" : "bg-[#cbdced]")} />
              ))}
            </div>
          </div>
        )}
      </div>

      {dashboard?.cached && (
        <div role="status" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50 px-4 py-2 text-sm text-amber-950">
          {cards.length ? "Showing saved progress. Recent changes may be missing." : "Your progress is unavailable."}
          <button type="button" onClick={refresh} className="min-h-10 font-semibold underline">Refresh</button>
        </div>
      )}

      {!dashboard ? (
        <div role="status" className="rounded-2xl bg-white p-8 text-slate-600">Loading your cases…</div>
      ) : cards.length > 0 && (
        <>
          {expanded ? (
            <ExpandedPatient key={expanded.caseId} card={expanded} onCollapse={() => select(null)} />
          ) : (
            <p className="mb-5 text-base text-slate-600">
              {passed === cards.length
                ? "You’ve passed every case. Select a patient to review feedback or practice again."
                : "Select a patient to review the case or begin a consultation."}
            </p>
          )}
          <section aria-label={expanded ? "Other cases" : "Patient cases"}
            className={cn("grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-3",
              expanded ? "lg:grid-cols-4" : "lg:grid-cols-5")}>
            {compact.map(card => <PatientProfileCard key={card.caseId} card={card} compact={!!expanded} onSelect={select} />)}
          </section>
        </>
      )}
    </>
  );
}
