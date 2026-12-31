import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { QuickSettings } from "@/components/LearnerSettings";

type TopBarProps = {
  title?: string;
  eyebrow?: string;
  returnCaseId?: string;
  showBrand?: boolean;
  showSettings?: boolean;
};

export function TopBar({
  title,
  eyebrow,
  returnCaseId,
  showBrand = true,
  showSettings = false,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-20 bg-[var(--color-background)]/95 px-4 pb-3 pt-4 backdrop-blur sm:px-6">
      <div className="flex items-start justify-between gap-3">
        <Link
          href={returnCaseId ? `/home?case=${encodeURIComponent(returnCaseId)}` : "/home"}
          aria-label="Back to My Cases"
          className="flex min-w-0 items-center gap-3"
        >
          <ArrowLeft className="size-5 shrink-0" />
          {showBrand ? (
            <Image
              src="/odontIQ-icon.svg"
              alt="odontIQ"
              width={44}
              height={44}
              priority
              className="size-11"
            />
          ) : null}
          <div className="min-w-0">
            {eyebrow ? (
              <p className="text-xs font-medium uppercase tracking-[0.16em] text-[var(--color-brand)]">
                {eyebrow}
              </p>
            ) : null}
            {title ? (
              <p className="truncate text-lg font-semibold text-[var(--color-text-primary)]">
                {title}
              </p>
            ) : null}
          </div>
        </Link>
        {showSettings && <QuickSettings />}
      </div>
    </header>
  );
}
