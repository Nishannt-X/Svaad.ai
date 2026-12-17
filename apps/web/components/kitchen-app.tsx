"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Languages, Menu, X, ArrowUpRight } from "lucide-react";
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
import { Brand, Landing } from "./common";
import { Browse, Auth, Tour, Library } from "./spaces";
import { BookFlow } from "./books";
import { Session } from "./session";
export function KitchenApp({ path }: { path: string[] }) {
  const [lang, setLang] = useState<Lang>("en"),
    [user, setUser] = useState<User | null>(null),
    [shelf, setShelf] = useState<Shelf>({
      recipes: apiUrl ? [] : seeds,
      purchases: [],
    }),
    [ready, setReady] = useState(false),
    [error, setError] = useState(""),
    [menu, setMenu] = useState(false);
  const page = path[0] || "",
    id = path[1];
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
  }, [refresh, page, id]);
  const t = (en: string, hi: string) => (lang === "hi" ? hi : en);
  const switchLang = () => {
    const next = lang === "hi" ? "en" : "hi";
    setLang(next);
    write("lang", next);
    document.documentElement.lang = next;
  };
  const section = [
    "",
    "market",
    "library",
    "auth",
    "onboard",
    "tour",
    "session",
    "purchases",
    "earnings",
  ].includes(page);
  const nav = (
    <>
      <Link href="/market">{t("Marketplace", "बाज़ार")}</Link>
      <Link href="/library">{t("My kitchen", "मेरी रसोई")}</Link>
      <Link href="/tour">{t("Walkthrough", "परिचय")}</Link>
    </>
  );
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
      <div className="shell">
        <header className="mast">
          <Brand />
          <nav>{nav}</nav>
          <div className="mast-tools">
            <button onClick={switchLang} className="language">
              <Languages size={17} />
              {t("हिन्दी", "EN")}
            </button>
            <Link className="btn nav-cta" href={user ? "/library" : "/auth"}>
              {user ? t("My library", "संग्रह") : t("Sign in", "लॉग इन")}
              <ArrowUpRight size={16} />
            </Link>
            <button
              className="menu"
              aria-expanded={menu}
              aria-label={t("Menu", "मेन्यू")}
              onClick={() => setMenu(!menu)}
            >
              {menu ? <X /> : <Menu />}
            </button>
          </div>
        </header>
        {menu && (
          <nav className="drop" onClick={() => setMenu(false)}>
            {nav}
          </nav>
        )}
        <main id="content" key={path.join("/")}>
          <div aria-live="polite">
            {error && <p className="notice">{error}</p>}
          </div>
          {page === "" ? (
            <Landing />
          ) : page === "market" ? (
            <Browse />
          ) : ["library", "purchases", "earnings"].includes(page) ? (
            <Library tab={page} />
          ) : page === "auth" || page === "onboard" ? (
            <Auth onboard={page === "onboard"} />
          ) : page === "tour" ? (
            <Tour />
          ) : page === "session" ? (
            <Session id={id} />
          ) : !section ? (
            <BookFlow page={page} id={id} />
          ) : null}
        </main>
        <footer>
          <Brand />
          <span>
            {t("The family recipe archive", "परिवार की रेसिपी का संग्रह")}
          </span>
          <Link href="/tour">{t("Help & walkthrough", "सहायता और परिचय")}</Link>
        </footer>
      </div>
    </KitchenContext.Provider>
  );
}
