"use client";

import { useId, useRef } from "react";
import { AudioLines, Check, Monitor, RotateCcw, Settings, Type, X } from "lucide-react";
import { useLearnerPreferences } from "@/hooks/useLearnerPreferences";
import { conversationText, defaultPreferences } from "@/lib/learnerPreferences";
import { cn } from "@/lib/utils";

const channels = [
  { key: "patientAudio", label: "Patient voice", description: "Play patient replies during consultations." },
  { key: "mentorAudio", label: "Mentor voice", description: "Read the debrief and mentor replies aloud." },
] as const;
const sizes = [
  { key: "standard", label: "Standard" },
  { key: "large", label: "Large" },
  { key: "extra", label: "Extra large" },
] as const;

export const settingsCard = "rounded-3xl border border-slate-200/90 bg-white p-5 shadow-[0_4px_16px_rgba(28,63,102,.05)] sm:p-6";
const heading = "flex items-center gap-2.5 text-xl font-bold tracking-tight";
const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700";

export function LearnerSettings({ compact = false }: { compact?: boolean }) {
  const { values, persistent, save } = useLearnerPreferences();
  const name = useId();
  const changed = !values.patientAudio || !values.mentorAudio || values.textSize !== defaultPreferences.textSize;
  const block = compact ? "py-4" : settingsCard;
  return (
    <div className={compact ? "divide-y divide-slate-200" : "space-y-5"}>
      <section className={block}>
        <h2 className={heading}><AudioLines className="size-5 text-blue-700" aria-hidden />Audio</h2>
        <div className="mt-2 divide-y divide-slate-100">
          {channels.map(({ key, label, description }) => (
            <button type="button" key={key} role="switch" aria-checked={values[key]}
              aria-labelledby={name + key} aria-describedby={name + key + "help"}
              onClick={() => save({ [key]: !values[key] })}
              className={cn("flex w-full cursor-pointer items-center justify-between gap-3 rounded-md py-4 text-left last:pb-1", focus)}>
              <span>
                <span id={name + key} className="block font-semibold">{label}</span>
                <span id={name + key + "help"} className="mt-0.5 block text-sm text-slate-600">{description}</span>
              </span>
              <span aria-hidden className={cn("flex h-7 w-12 shrink-0 items-center rounded-full px-1 motion-safe:transition-colors",
                values[key] ? "bg-blue-700" : "bg-slate-500")}>
                <span className={cn("grid size-5 place-items-center rounded-full bg-white shadow-sm motion-safe:transition-transform",
                  values[key] && "translate-x-5")}>
                  {values[key] && <Check className="size-3.5 text-blue-700" strokeWidth={3} />}
                </span>
              </span>
            </button>
          ))}
        </div>
      </section>
      <section className={block}>
        <h2 id={name + "size"} className={heading}><Type className="size-5 text-blue-700" aria-hidden />Text size</h2>
        <p className="mt-2 text-sm text-slate-600">Applies to conversations and report transcripts.</p>
        <div role="radiogroup" aria-labelledby={name + "size"} className="mt-4 grid grid-cols-3 gap-1 rounded-2xl bg-slate-100 p-1">
          {sizes.map(({ key, label }) => (
            <label key={key} className="relative flex cursor-pointer">
              <input className="peer sr-only" type="radio" name={name} value={key} checked={values.textSize === key}
                onChange={() => save({ textSize: key })} />
              <span className="grid min-h-11 w-full place-items-center rounded-xl px-1 text-center text-sm font-semibold text-slate-600 peer-checked:bg-blue-700 peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-800">
                {label}
              </span>
            </label>
          ))}
        </div>
        <div className="mt-4 rounded-2xl rounded-tl-md bg-[#eef4fa] px-4 py-3">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-600">Preview</p>
          <p className={conversationText[values.textSize]}>The pain started a few days ago.</p>
        </div>
      </section>
      <div className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-1", compact && "pt-2")}>
        <p role="status" className={cn("flex items-center gap-2 text-sm", persistent ? "text-slate-600" : "text-amber-900")}>
          <Monitor className="size-4 shrink-0" aria-hidden />
          {persistent ? "Saved automatically in this browser" : "Storage unavailable. Changes last until you reload."}
        </p>
        <button type="button" disabled={!changed} onClick={() => save(defaultPreferences)}
          className={cn("flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg text-sm font-semibold text-blue-700 hover:underline disabled:cursor-default disabled:text-slate-500 disabled:no-underline", focus)}>
          <RotateCcw className="size-4" aria-hidden />Restore defaults
        </button>
      </div>
    </div>
  );
}

export function QuickSettings() {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  function open() {
    window.dispatchEvent(new Event("odontiq:open-settings"));
    dialog.current?.showModal();
  }

  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-label="Settings" onClick={open}
        className={cn("grid size-11 shrink-0 cursor-pointer place-items-center rounded-full bg-white text-[var(--color-brand)] shadow-sm hover:bg-blue-50", focus)}>
        <Settings aria-hidden className="size-5" />
      </button>
      <dialog ref={dialog} aria-labelledby={titleId}
        className="fixed inset-0 m-auto max-h-[90dvh] w-[min(32rem,94vw)] max-w-none overscroll-contain rounded-3xl bg-white px-5 pb-3 text-[#142743] shadow-xl backdrop:bg-slate-950/45 sm:px-6">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white pt-3 pb-2">
          <h1 id={titleId} className="text-2xl font-bold tracking-tight">Settings</h1>
          <button type="button" aria-label="Close settings" className={cn("grid size-11 cursor-pointer place-items-center rounded-full hover:bg-slate-100", focus)}
            onClick={() => dialog.current?.close()}><X className="size-5" /></button>
        </div>
        <LearnerSettings compact />
      </dialog>
    </>
  );
}
