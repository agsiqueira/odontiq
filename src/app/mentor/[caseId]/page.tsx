import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { notFound } from "next/navigation";

import { QuickSettings } from "@/components/LearnerSettings";
import { MentorGeneratedDebrief } from "@/components/MentorGeneratedDebrief";
import { getCaseById } from "@/lib/cases";
import { getCaseDisplayLabel } from "@/lib/caseDisplay";

type MentorPageProps = {
  params: Promise<{ caseId: string }>;
  searchParams: Promise<{ attemptId?: string | string[] }>;
};

export default async function MentorPage({ params, searchParams }: MentorPageProps) {
  const { caseId } = await params;
  const requested = (await searchParams).attemptId;
  const attemptId = (Array.isArray(requested) ? requested[0] : requested)?.trim();
  const patient = getCaseById(caseId);
  if (!patient) notFound();

  return (
    <div className="min-h-dvh bg-gradient-to-b from-[#e8f2fc] to-[#f3f7fb] text-[#142743]">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:h-20 sm:px-8">
          <Image src="/odontIQ-logo.svg" alt="odontIQ" width={176} height={50} priority className="h-8 w-auto sm:h-11" />
          <Link href={`/home?case=${encodeURIComponent(caseId)}`}
            className="ml-auto flex min-h-11 items-center gap-1.5 text-sm font-semibold text-blue-700 hover:underline sm:text-base">
            <ArrowLeft className="size-4" aria-hidden />My Cases
          </Link>
          <span className="h-6 border-l border-slate-200" />
          <QuickSettings />
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-8 lg:py-7">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight sm:text-4xl">Mentor Debrief</h1>
              <span className="rounded-full border border-blue-200 bg-white/60 px-3 py-1 text-sm font-semibold text-slate-600">Optional</span>
            </div>
            <div className="mt-3 flex items-center gap-2.5 text-sm text-slate-600 sm:text-base">
              <Image src={patient.assets.rest} alt="" width={40} height={40} className="size-9 rounded-full object-cover ring-2 ring-white" />
              <span className="font-bold text-[#142743]">{patient.patientName}</span>
              <span aria-hidden>·</span>{getCaseDisplayLabel(caseId)}
            </div>
          </div>
          {attemptId && (
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:items-end">
              <Link href={`/reports/${caseId}?attemptId=${encodeURIComponent(attemptId)}`} prefetch={false}
                className="inline-flex min-h-12 items-center justify-center gap-3 rounded-xl bg-[#1859b7] px-5 font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-800">
                Go straight to report <ArrowRight className="size-5" aria-hidden />
              </Link>
              <p className="text-center text-sm text-slate-600">You can return to this debrief from your report.</p>
            </div>
          )}
        </div>
        <MentorGeneratedDebrief key={attemptId} caseId={caseId} patientName={patient.patientName} attemptId={attemptId} />
      </main>
    </div>
  );
}
