"use client";
import Link from "next/link";
import { useApp } from "@/lib/app";
import { Brand } from "./brand";
import { LangToggle } from "./app-shell";

/** Marketing and auth pages: a quiet header, no app navigation. */
export function PublicShell({ children }: { children: React.ReactNode }) {
  const { t, user } = useApp();
  return (
    <>
      <a href="#content" className="skip">
        {t("Skip to content", "सामग्री पर जाएँ")}
      </a>
      <header className="mast">
        <Brand />
        <div className="mast-tools">
          <LangToggle />
          <Link href={user ? "/kitchen" : "/auth"} className="btn secondary" style={{ minHeight: 42 }}>
            {user ? t("My kitchen", "मेरी रसोई") : t("Sign in", "लॉग इन")}
          </Link>
        </div>
      </header>
      <main id="content">{children}</main>
    </>
  );
}
