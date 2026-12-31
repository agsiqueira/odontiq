import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const readSource = (relativePath: string) =>
  readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");

const [appShell, homePage, cases, card, casesPage, reportsPage, onboarding] =
  await Promise.all([
    readSource("src/components/AppShell.tsx"),
    readSource("src/app/home/page.tsx"),
    readSource("src/components/MyCases.tsx"),
    readSource("src/components/PatientProfileCard.tsx"),
    readSource("src/app/cases/page.tsx"),
    readSource("src/app/reports/page.tsx"),
    readSource("src/components/EncounterOnboarding.tsx"),
  ]);

assert.match(appShell, /max-w-\[30rem\][^"\n]*md:max-w-\[48rem\]/);
for (const legacy of [casesPage, reportsPage]) assert(legacy.includes('redirect("/home")'));
assert.doesNotMatch(appShell + homePage + cases, /BottomNavigation|CasesCarousel|Case Library/);
assert(homePage.includes('href="/settings"'));
assert(homePage.includes("max-w-7xl"));
assert(cases.includes("grid-cols-2") && cases.includes("md:grid-cols-3"));
assert(cases.includes("lg:grid-cols-5") && cases.includes("lg:grid-cols-4"));
assert(cases.includes("card !== expanded"));
const compactCard = card.slice(card.indexOf("export function PatientProfileCard"), card.indexOf("function displayDate"));
assert(compactCard.includes("<button"));
assert(compactCard.includes("onSelect(card.caseId)"));
assert.doesNotMatch(compactCard, /<Link|router\.push|openingStatement|\/api\/encounters/);
assert(card.includes("Attempt history"));
assert(card.includes('event.key === "Escape"'));
assert.match(onboarding, /max-w-2xl/);
assert.match(onboarding, /sm:grid-cols-2/);
assert.match(onboarding, /size="lg"/);
console.log("Responsive My Cases shell and case-selection validation passed.");
