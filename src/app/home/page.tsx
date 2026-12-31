import Image from "next/image";
import Link from "next/link";
import { Settings } from "lucide-react";

import { MyCases } from "@/components/MyCases";
import { CASES } from "@/lib/cases";
import { describePatient } from "@/lib/patientCardPresentation";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ case?: string | string[] }>;
}) {
  const requestedCase = (await searchParams).case;
  return (
    <div className="min-h-dvh bg-gradient-to-b from-[#e8f2fc] to-[#f3f7fb] text-[#142743]">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:h-20 sm:px-8">
          <Image src="/odontIQ-logo.svg" alt="odontIQ" width={176} height={50}
            priority className="h-9 w-auto sm:h-11" />
          <Link href="/settings" aria-label="Settings"
            className="grid size-11 place-items-center rounded-full text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-700">
            <Settings className="size-6" />
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 pt-6 pb-12 sm:px-8 lg:pt-8">
        <MyCases patients={CASES.map(describePatient)}
          initialCase={typeof requestedCase === "string" ? requestedCase : undefined} />
      </main>
    </div>
  );
}
