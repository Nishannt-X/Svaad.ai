"use client";

import { Moon, Sun } from "lucide-react";
import { useApp } from "@/lib/app";

export function ThemeToggle() {
  const { theme, toggleTheme, t } = useApp();
  const dark = theme === "dark";
  return (
    <button
      type="button"
      className="btn secondary icon mast-theme"
      aria-label={t("Dark mode", "डार्क मोड")}
      aria-pressed={dark}
      onClick={toggleTheme}
    >
      {dark ? <Sun aria-hidden /> : <Moon aria-hidden />}
    </button>
  );
}
