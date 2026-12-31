"use client";

import { SignOutButton, useUser } from "@clerk/nextjs";
import { ArrowLeft, LogOut, UserRound } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { LearnerSettings, settingsCard } from "@/components/LearnerSettings";
import { MicrophoneCheck } from "@/components/MicrophoneCheck";

export default function SettingsPage() {
  const { user } = useUser();
  const name = user?.fullName || user?.username;
  const email = user?.primaryEmailAddress?.emailAddress;

  return (
    <div className="min-h-dvh bg-gradient-to-b from-[#e8f2fc] to-[#f3f7fb] text-[#142743]">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-4 sm:h-20 sm:px-8">
          <Image src="/odontIQ-logo.svg" alt="odontIQ" width={176} height={50} priority className="h-9 w-auto sm:h-11" />
          <Link href="/home" className="flex min-h-11 items-center gap-2 rounded-lg text-sm font-semibold text-blue-700 hover:underline focus-visible:outline-2 sm:text-base">
            <ArrowLeft className="size-4" aria-hidden />My Cases
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 pt-6 pb-12 sm:px-8 lg:pt-8">
        <h1 className="mb-6 text-3xl font-bold tracking-tight sm:text-4xl">Settings</h1>
        <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.7fr)_minmax(17rem,1fr)]">
          <LearnerSettings />
          <aside className="grid min-w-0 gap-5">
            <section className={settingsCard}>
              <h2 className="text-xl font-bold tracking-tight">Account</h2>
              <div className="my-4 flex items-center gap-3">
                <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-full bg-blue-100 text-lg font-bold text-blue-800">
                  {name ? name.split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase() : <UserRound className="size-6" />}
                </span>
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="font-semibold">{name || email || "Signed in"}</p>
                  {name && email && <p className="mt-0.5 text-sm text-slate-600">{email}</p>}
                </div>
              </div>
              <SignOutButton redirectUrl="/login">
                <button type="button" className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 text-sm font-semibold hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-700">
                  <LogOut className="size-4" aria-hidden />Sign out
                </button>
              </SignOutButton>
            </section>
            <MicrophoneCheck />
          </aside>
        </div>
      </main>
    </div>
  );
}
