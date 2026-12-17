"use client";
import { useCallback, useEffect, useState } from "react";
import {
  api,
  apiUrl,
  read,
  write,
  currentUser,
  type User,
  type Shelf,
} from "@/lib/api";
import { seeds, translated, type Lang } from "@/lib/recipes";
import { KitchenContext } from "@/lib/kitchen-context";
export function KitchenProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLang] = useState<Lang>("en"),
    [user, setUser] = useState<User | null>(null),
    [shelf, setShelf] = useState<Shelf>({
      recipes: apiUrl ? [] : seeds,
      purchases: [],
    }),
    [ready, setReady] = useState(false),
    [error, setError] = useState("");
  const refresh = useCallback(async () => {
    setUser(currentUser());
    setShelf(await api.shelf());
    setError("");
  }, []);
  useEffect(() => {
    let mounted = true;
    async function load() {
      try {
        const lang = read<Lang>("lang", "en");
        setLang(lang);
        document.documentElement.lang = lang;
        await refresh();
      } catch (e) {
        setError(String(e));
      } finally {
        if (mounted) setReady(true);
      }
    }
    void load();
    return () => {
      mounted = false;
    };
  }, [refresh]);
  const t = (en: string, hi: string) => (lang === "hi" ? hi : en);
  const switchLang = () => {
    const next = lang === "hi" ? "en" : "hi";
    setLang(next);
    write("lang", next);
    document.documentElement.lang = next;
  };
  return (
    <KitchenContext.Provider
      value={{
        lang,
        switchLang,
        t,
        p: (pair) => translated(pair, lang),
        user,
        shelf,
        ready,
        refresh,
        error,
      }}
    >
      <a href="#content" className="skip">
        {t("Skip to content", "सामग्री पर जाएँ")}
      </a>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {children}
    </KitchenContext.Provider>
  );
}
