"use client";

import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight, Check, ChevronDown, ChevronUp, Clock3, Expand, FileText, History, UserRound,
} from "lucide-react";

import type { CaseStatus } from "@/lib/caseProgress";
import {
  reportHref, statusLabels, type PatientCardPresentation,
} from "@/lib/patientCardPresentation";
import { ATTEMPT_LIMIT } from "@/lib/persistence/repositories/completedAttemptPolicy";
import { cn } from "@/lib/utils";

type Card = PatientCardPresentation;

const colors = {
  new: "bg-slate-100 text-slate-700",
  active: "bg-blue-50 text-blue-800",
  preparing: "bg-violet-50 text-violet-800",
  interrupted: "bg-rose-50 text-rose-800",
  passed: "bg-emerald-50 text-emerald-800",
  "not-passed": "bg-amber-50 text-amber-900",
};

function Status({ status }: { status: CaseStatus }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold", colors[status])}>
      {status === "passed" && <Check className="size-3.5" aria-hidden="true" />}
      {statusLabels[status]}
    </span>
  );
}

function CaseBadges({ card }: { card: Card }) {
  return (
    <>
      {card.passed && card.status !== "passed" && <Status status="passed" />}
      <Status status={card.status} />
    </>
  );
}

export function PatientProfileCard({ card, compact, onSelect }: { card: Card; compact: boolean; onSelect: (id: string) => void }) {
  return (
    <button type="button" id={`open-${card.caseId}`} aria-expanded={false}
      onClick={() => onSelect(card.caseId)}
      className={cn("group flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-2 text-left shadow-sm transition hover:border-blue-300 hover:shadow-md focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-blue-700 motion-safe:hover:-translate-y-1 sm:rounded-3xl sm:p-3",
        compact && "lg:flex-row lg:items-center lg:gap-3 lg:rounded-2xl")}>
      <span className={cn("relative aspect-square max-h-56 w-full overflow-hidden rounded-xl bg-slate-100 sm:rounded-2xl",
        compact && "lg:aspect-auto lg:w-[36%] lg:min-h-28 lg:self-stretch lg:rounded-xl")}>
        <Image src={card.photo} alt="" fill sizes="(min-width: 1024px) 290px, (min-width: 768px) 33vw, 50vw"
          className="object-cover object-[50%_30%]" />
      </span>
      <span className={cn("flex w-full min-w-0 flex-1 flex-col items-start px-1 py-2 sm:px-2 sm:py-3",
        compact && "lg:p-0")}>
        <span className="flex w-full items-center justify-between text-sm font-semibold text-slate-600">
          {card.caseLabel}
          <Expand className="size-4 text-[var(--color-brand)]" aria-hidden="true" />
        </span>
        <span className={cn("mt-1 mb-3 text-lg leading-tight font-bold tracking-tight sm:text-xl",
          compact && "lg:text-base xl:text-lg")}>{card.patientName}</span>
        <span className="mt-auto flex flex-wrap gap-1"><CaseBadges card={card} /></span>
      </span>
    </button>
  );
}

function displayDate(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  }).format(new Date(value));
}

function AttemptHistory({ card }: { card: Card }) {
  const count = card.attempts.length;
  if (!count) return null;
  return (
    <details className="group/history border-t border-slate-200">
      <summary className="flex min-h-13 cursor-pointer list-none items-center gap-2 rounded-lg px-4 text-sm font-semibold text-[var(--color-brand)] hover:bg-blue-50 sm:px-6 [&::-webkit-details-marker]:hidden">
        <History className="size-4" aria-hidden="true" />
        Attempt history ({count === ATTEMPT_LIMIT ? `${count} saved` : count})
        <ChevronDown className="size-4 group-open/history:rotate-180" aria-hidden="true" />
      </summary>
      <ol className="max-h-72 overflow-auto divide-y divide-slate-200 bg-slate-50 px-4 sm:px-6">
        {card.attempts.map((attempt, index) => (
          <li key={attempt.attemptId} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
            <span className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 sm:w-auto">
              <FileText className="hidden size-4 text-slate-500 sm:block" aria-hidden="true" />
              <span className="min-w-20 font-semibold">{count < ATTEMPT_LIMIT ? `Attempt ${count - index}` : index === 0 ? "Latest" : "Earlier"}</span>
              <span className="text-slate-600 sm:min-w-48">{displayDate(attempt.date)}</span>
            </span>
            <Status status={attempt.status} />
            <Link href={`/mentor/${card.caseId}?attemptId=${encodeURIComponent(attempt.attemptId)}`} prefetch={false}
              className="ml-auto inline-flex min-h-10 items-center font-semibold text-blue-700 hover:underline">
              Mentor debrief<span className="sr-only"> for {card.patientName}, {displayDate(attempt.date)}</span>
            </Link>
            <Link href={reportHref(card.caseId, attempt)} prefetch={false}
              className="inline-flex min-h-10 items-center gap-1 font-semibold text-[var(--color-brand)] hover:underline">
              {attempt.status === "preparing" ? "View progress" :
                attempt.status === "interrupted" ? "Recover report" : "View report"}
              <span className="sr-only"> for {card.patientName}, {displayDate(attempt.date)}</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ol>
    </details>
  );
}

export function ExpandedPatient({ card, onCollapse }: { card: Card; onCollapse: () => void }) {
  const activity = displayDate(card.activeAt ?? card.attempts[0]?.date);
  return (
    <article id="selected-case" aria-labelledby="selected-patient"
      onKeyDown={event => { if (event.key === "Escape") onCollapse(); }}
      className="mb-5 scroll-mt-4 overflow-hidden rounded-3xl border border-blue-200 bg-white shadow-[var(--elevation-subtle)] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-200">
      <div className="grid gap-4 p-4 sm:grid-cols-[32%_1fr] sm:gap-6 sm:p-5 lg:grid-cols-[29%_1fr]">
        <div className="relative h-48 overflow-hidden rounded-2xl bg-slate-100 sm:h-full sm:min-h-56">
          <Image src={card.photo} alt="" fill sizes="(min-width: 1024px) 360px, (min-width: 640px) 32vw, 92vw"
            className="object-cover object-[50%_24%]" />
        </div>
        <div className="min-w-0 self-center sm:pr-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-sm font-semibold text-slate-600">{card.caseLabel}</span>
            <CaseBadges card={card} />
            <button id="case-collapse" type="button" aria-expanded="true" aria-controls="selected-case"
              aria-label={`Collapse ${card.patientName}`} onClick={onCollapse}
              className="ml-auto inline-flex min-h-10 cursor-pointer items-center gap-1 rounded-xl px-2 text-sm font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-700">
              Collapse <ChevronUp className="size-4" />
            </button>
          </div>
          <h2 id="selected-patient" className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">{card.patientName}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
            <span className="flex items-center gap-1.5"><UserRound className="size-4" />Age {card.age}</span>
            <span className="flex items-center gap-1.5"><Clock3 className="size-4" />{card.duration} estimated</span>
            {activity && <span>{card.activeAt ? "Last active" : "Last attempt"} {activity}</span>}
          </div>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-slate-700 lg:text-lg">
            “{card.openingStatement}”
          </p>
          {card.latestResult && (
            <p className="mt-3 text-sm text-slate-700">
              Latest practice attempt <Status status={card.latestResult} /> Your earlier pass still counts.
            </p>
          )}
          {card.status === "interrupted" && (
            <p className="mt-3 text-sm text-slate-700">Your consultation is saved. Open the report to retry feedback.</p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
            <Link href={card.primary.href} prefetch={false}
              className={cn("inline-flex min-h-11 items-center justify-center gap-3 rounded-xl px-5 text-sm font-semibold text-white sm:text-base",
                card.status === "active" ? "bg-emerald-700 hover:bg-emerald-800" : "bg-[var(--color-brand)] hover:bg-blue-800")}>
              {card.primary.label} <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
            {card.secondary && (
              <Link href={card.secondary.href} prefetch={false}
                className="inline-flex min-h-11 items-center font-semibold text-[var(--color-brand)] hover:underline">
                {card.secondary.label}
              </Link>
            )}
          </div>
        </div>
      </div>
      <AttemptHistory card={card} />
    </article>
  );
}
