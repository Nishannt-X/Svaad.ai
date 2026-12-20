"use client";
/**
 * The one account control in the app header: a round button with the cook's
 * initial that opens a small menu: her name, then profile, dark mode and the
 * walkthrough. The email stays on the profile page.
 * Uses the native popover, so Escape and tapping outside close it.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { CircleHelp, LogIn, Moon, UserRound } from "lucide-react";
import { useApp } from "@/lib/app";
import { startTour } from "@/components/tour/tour";

export function AccountMenu() {
  const { ready, user, t, theme, toggleTheme } = useApp();
  const path = usePathname();
  const menu = useRef<HTMLDivElement>(null);
  const close = () => {
    try {
      menu.current?.hidePopover();
    } catch { /* already closed */ }
  };

  // A route change always closes the menu.
  useEffect(close, [path]);

  if (!ready) return <span className="account-button" aria-hidden />;
  const name = user?.name.trim() || "";
  const initial = name ? [...name][0]!.toLocaleUpperCase() : "";

  return (
    <>
      <button
        type="button"
        className="account-button"
        popoverTarget="account-menu"
        aria-haspopup="true"
        aria-label={user ? t(`Menu for ${name}`, `${name} का मेन्यू`) : t("Menu", "मेन्यू")}
        title={name || undefined}
        data-tour="help"
      >
        {initial ? <span className="account-initial" aria-hidden>{initial}</span> : <UserRound aria-hidden />}
      </button>
      <div id="account-menu" ref={menu} popover="auto" className="account-menu">
        {user && (
          <div className="account-menu-head">
            <span className="account-initial" aria-hidden>{initial}</span>
            <strong>{name}</strong>
          </div>
        )}
        {user ? (
          <Link href="/me" className="account-menu-item" onClick={close}>
            <UserRound aria-hidden />
            {t("Profile and settings", "प्रोफ़ाइल और सेटिंग")}
          </Link>
        ) : path !== "/auth" && (
          <Link href="/auth" className="account-menu-item" onClick={close}>
            <LogIn aria-hidden />
            {t("Sign in", "लॉग इन")}
          </Link>
        )}
        <label className="account-menu-item">
          <Moon aria-hidden />
          <span>{t("Dark mode", "डार्क मोड")}</span>
          <input type="checkbox" role="switch" className="switch" checked={theme === "dark"} onChange={toggleTheme} />
        </label>
        <button type="button" className="account-menu-item" onClick={() => { close(); startTour(); }}>
          <CircleHelp aria-hidden />
          {t("Show me around", "मुझे सब दिखाइए")}
        </button>
      </div>
    </>
  );
}
