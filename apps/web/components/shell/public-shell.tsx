"use client";
import Link from "next/link";
import { useApp } from "@/lib/app";
import { Brand } from "./brand";
import { LangToggle } from "./app-shell";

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
          <LangToggle />
          <Link href="/kitchen" className="btn secondary" style={{ minHeight: 42 }}>
            {t("My kitchen", "मेरी रसोई")}
          </Link>
          <Link href="/auth" className="btn primary" style={{ minHeight: 42 }}>
            {t("Sign in", "लॉग इन")}
          </Link>
        </div>
      </header>
      <main id="content">{children}</main>
    </>
  );
}
