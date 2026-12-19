"use client";
import Link from "next/link";
import { useApp } from "@/lib/app";
import { Brand } from "./brand";
import { AccountLink, LangToggle } from "./app-shell";
import { ThemeToggle } from "./theme-toggle";
import { CookingPot } from "lucide-react";

/** Marketing and auth pages: a quiet header, no app navigation. */
export function PublicShell({ children }: { children: React.ReactNode }) {
  const { t } = useApp();

  return (
    <>
      <a href="#content" className="skip">
        {t("Skip to content", "सामग्री पर जाएँ")}
      </a>
      <header className="mast">
        <Brand />
        <div className="mast-tools">
          <div className="mast-preferences">
            <ThemeToggle />
            <LangToggle />
          </div>
          <Link href="/kitchen" className="btn secondary mast-kitchen" style={{ minHeight: 48 }} aria-label={t("My kitchen", "मेरी रसोई")}>
            <CookingPot className="mast-kitchen-icon" aria-hidden />
            <span className="mast-kitchen-label">{t("My kitchen", "मेरी रसोई")}</span>
          </Link>
          <AccountLink primary />
        </div>
      </header>
      <main id="content">{children}</main>
    </>
  );
}
