import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import { LocalEncounterStorageScope } from "@/components/LocalEncounterStorageScope";
import "./globals.css";

export const metadata: Metadata = {
  title: process.env.ODONTIQ_ENV === "staging" ? "[STAGING] odontIQ" : "odontIQ",
  robots: process.env.ODONTIQ_ENV === "staging" ? { index: false, follow: false } : undefined,
  description: "Dental virtual patient simulations",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <ClerkProvider>
          <LocalEncounterStorageScope>{children}</LocalEncounterStorageScope>
        </ClerkProvider>
      </body>
    </html>
  );
}
