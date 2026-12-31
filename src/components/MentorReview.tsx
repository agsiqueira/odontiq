import React from "react";
import { ChevronLeft, ChevronRight, Lightbulb, MessagesSquare, X } from "lucide-react";
import type { ReviewExchange } from "@/lib/mentorReview";

type ReviewProps = {
  item: ReviewExchange;
  at: number;
  count: number;
  name: string;
  example: boolean;
  onExample: () => void;
  onChange: (at: number | null) => void;
};

function Line({ item, speaker }: { item: ReviewExchange; speaker: "student" | "patient" }) {
  const line = item[speaker];
  const { role, start, end } = item.highlight;
  if (role !== speaker) return line;

  return <React.Fragment>{line.slice(0, start)}<mark className="rounded bg-emerald-100 px-0.5 font-semibold text-emerald-900">
    {line.slice(start, end)}
  </mark>{line.slice(end)}</React.Fragment>;
}

const arrow = "grid size-10 shrink-0 place-items-center rounded-xl border border-blue-200 bg-white hover:bg-blue-100 disabled:opacity-40";

export function MentorReview({ item, at, count, name, example, onExample, onChange }: ReviewProps) {
  return (
    <section aria-label="Exchange review" onKeyDown={event => {
      if (event.key === "Escape") onChange(null);
      if (event.key === "ArrowLeft" && at > 0) onChange(at - 1);
      if (event.key === "ArrowRight" && at < count - 1) onChange(at + 1);
    }}>
      <p className="mb-4 leading-relaxed">{item.coaching}</p>
      <div className="rounded-2xl border border-blue-200 bg-[#f1f7ff] px-4 sm:px-6">
        <div className="flex flex-wrap items-center gap-2 border-b border-blue-100 py-2 text-sm font-semibold text-blue-700 sm:text-base">
          <MessagesSquare className="hidden size-5 sm:block" aria-hidden />
          <h3 aria-live="polite">Exchange {at + 1} of {count}</h3>
          {count > 1 && <>
            <button type="button" aria-label="Previous exchange" className={arrow} disabled={at === 0} onClick={() => onChange(at - 1)}><ChevronLeft className="size-5" /></button>
            <button type="button" aria-label="Next exchange" className={arrow} disabled={at === count - 1} onClick={() => onChange(at + 1)}><ChevronRight className="size-5" /></button>
          </>}
          <button type="button" onClick={() => onChange(null)} className="ml-auto inline-flex min-h-11 items-center gap-1.5 text-sm hover:underline">
            Close review <X className="size-4" aria-hidden />
          </button>
        </div>
        <dl className="grid gap-1 py-4 text-[0.94em] leading-relaxed sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-6 sm:gap-y-4">
          <dt className="font-bold text-blue-800">You</dt>
          <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]"><Line item={item} speaker="student" /></dd>
          <dt className="mt-2 font-bold text-emerald-800 sm:mt-0">{name}</dt>
          <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]"><Line item={item} speaker="patient" /></dd>
        </dl>
      </div>
      <button type="button" onClick={onExample} aria-expanded={example} className="mt-2 flex min-h-11 items-center gap-2 text-base font-semibold text-blue-700 hover:underline">
        <Lightbulb aria-hidden className="size-5" />{example ? "Hide example" : "See an example"}
      </button>
      {example && <p className="mb-3 border-l-4 border-emerald-300 pl-4 leading-relaxed"><span className="block text-sm font-bold text-emerald-800">One way to ask</span>{item.example}</p>}
    </section>
  );
}
