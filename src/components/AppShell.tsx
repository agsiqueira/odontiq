import type { ReactNode } from "react";

import { TopBar } from "@/components/TopBar";
import { cn } from "@/lib/utils";

type AppShellProps = {
  children: ReactNode;
  title?: string;
  eyebrow?: string;
  returnCaseId?: string;
  showBrand?: boolean;
  showSettings?: boolean;
  showTopBar?: boolean;
  className?: string;
};

export function AppShell({
  children,
  title,
  eyebrow,
  returnCaseId,
  showBrand = true,
  showSettings = false,
  showTopBar = true,
  className,
}: AppShellProps) {
  return (
    <div className="min-h-dvh bg-[var(--color-background)] text-[var(--color-text-primary)]">
      <div className="mx-auto flex min-h-dvh w-full max-w-[30rem] flex-col bg-[var(--color-background)] md:max-w-[48rem]">
        {showTopBar ? (
          <TopBar
            title={title}
            eyebrow={eyebrow}
            returnCaseId={returnCaseId}
            showBrand={showBrand}
            showSettings={showSettings}
          />
        ) : null}
        <main className={cn("flex-1 px-4 py-4 sm:px-6", className)}>
          {children}
        </main>
      </div>
    </div>
  );
}
