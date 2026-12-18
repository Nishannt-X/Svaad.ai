"use client";
import { BookIcon as BookOpen } from "@/components/ui/book-icon";
/**
 * Signed-in application shell. Phones get a bottom tab bar with a raised
 * record button; desktops get a side rail. Each page sets its own title,
 * back target and actions through <TopBar>. Live session and cook-along run
 * full-bleed without chrome.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  CircleHelp,
  CookingPot,
  Refrigerator,
  Mic,
  ShoppingBasket,
  UserRound,
  Wallet,
} from "lucide-react";
import { useApp } from "@/lib/app";
import { Brand } from "./brand";
import { Tour, startTour } from "@/components/tour/tour";

const tabs = [
  { href: "/kitchen", icon: CookingPot, en: "Kitchen", hi: "रसोई", tour: "tab-kitchen" },
  { href: "/market", icon: ShoppingBasket, en: "Market", hi: "बाज़ार", tour: "tab-market" },
  { href: "/record", icon: Mic, en: "Record", hi: "रिकॉर्ड", tour: "tab-record" },
  { href: "/shelf", icon: BookOpen, en: "Shelf", hi: "किताबें", tour: "tab-shelf" },
  { href: "/me", icon: UserRound, en: "Profile", hi: "प्रोफ़ाइल", tour: "tab-me" },
] as const;

const tabFor: Record<string, string> = {
  kitchen: "/kitchen",
  record: "/record",
  review: "/record",
  market: "/market",
  cooks: "/market",
  shelf: "/shelf",
  book: "/shelf",
  publish: "/shelf",
  purchases: "/shelf",
  guide: "/shelf",
  me: "/me",
  earnings: "/me",
};

/** Routes that run without any chrome. */
const bare = (path: string) => /^\/(record|guide)\/[^/]+/.test(path);
/** Routes with a top bar but no tabs: reading and paying. */
const focus = (path: string) => /^\/(book|publish)\/|\/checkout$/.test(path);

type Bar = { title?: string; back?: string; actions?: ReactNode };
const BarCtx = createContext<(b: Bar) => void>(() => {});

/** Set the contextual top bar for the current page. */
export function TopBar(props: Bar) {
  const set = useContext(BarCtx);
  const { title, back, actions } = props;
  useEffect(() => {
    set({ title, back, actions });
    return () => set({});
    // actions is a fresh element each render; title/back identify the bar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set, title, back]);
  return null;
}

export function LangToggle() {
  const { lang, toggleLang } = useApp();
  return (
    <button
      className="lang-toggle"
      onClick={toggleLang}
      aria-label={lang === "hi" ? "Switch to English" : "हिन्दी में देखें"}
      data-tour="lang"
    >
      {lang === "hi" ? "English" : "हिन्दी"}
    </button>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { t, user } = useApp();
  const [bar, setBar] = useState<Bar>({});
  const [scrolled, setScrolled] = useState(false);
  const area = path.split("/")[1] || "kitchen";
  const active = tabFor[area] || "/kitchen";
  const activeTab = tabs.find((x) => x.href === active)!;

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  if (bare(path))
    return (
      <BarCtx.Provider value={setBar}>
        <main id="content">{children}</main>
        <Tour />
      </BarCtx.Provider>
    );

  const isFocus = focus(path);
  const depth = path.split("/").filter(Boolean).length;
  const back = bar.back ?? (depth > 1 ? active : undefined);
  const headerTitle = bar.title ?? (back ? t(activeTab.en, activeTab.hi) : "");

  return (
    <BarCtx.Provider value={setBar}>
      <a href="#content" className="skip">
        {t("Skip to content", "सामग्री पर जाएँ")}
      </a>
      <div className={"app " + (isFocus ? "" : "with-chrome") + (headerTitle ? " has-page-title" : "")}>
        {!isFocus && (
          <aside className="rail" aria-label={t("Main", "मुख्य")}>
            <Brand href="/kitchen" />
            <Link href="/record" className="btn primary block rail-record" data-tour="rail-record">
              <Mic />
              {t("Record a recipe", "रेसिपी रिकॉर्ड करें")}
            </Link>
            <nav aria-label={t("Sections", "हिस्से")}>
              {tabs
                .filter((x) => x.href !== "/record")
                .map(({ href, icon: Icon, en, hi, tour }) => (
                  <Link
                    key={href}
                    href={href}
                    className="rail-link"
                    aria-current={active === href && area !== "earnings" && area !== "fridge" ? "page" : undefined}
                    data-tour={"rail-" + tour.slice(4)}
                  >
                    <Icon aria-hidden />
                    {t(en, hi)}
                  </Link>
                ))}
              <Link href="/fridge" className="rail-link" aria-current={area === "fridge" ? "page" : undefined}>
                <Refrigerator aria-hidden />
                {t("What can I make?", "क्या बना सकते हैं?")}
              </Link>
              <Link
                href="/earnings"
                className="rail-link"
                aria-current={area === "earnings" ? "page" : undefined}
              >
                <Wallet aria-hidden />
                {t("Earnings", "कमाई")}
              </Link>
            </nav>
            <div className="rail-foot">
              <button className="rail-link" onClick={() => startTour()} style={{ border: 0, background: "none", cursor: "pointer" }}>
                <CircleHelp aria-hidden />
                {t("Show me around", "मुझे सब दिखाइए")}
              </button>
            </div>
          </aside>
        )}
        <div className="desk">
          <header className="topbar" data-scrolled={scrolled}>
            {back ? (
              <Link href={back} className="btn quiet icon" aria-label={t("Back", "वापस")}>
                <ArrowLeft />
              </Link>
            ) : (
              <span className="mobile-brand" style={{ paddingLeft: 8 }}>
                <Brand href="/kitchen" />
              </span>
            )}
            <span className="topbar-spacer" aria-hidden />
            <div className="topbar-title">
              {headerTitle}
            </div>
            {bar.actions}
            <button
              className="btn quiet icon"
              onClick={() => startTour()}
              aria-label={t("Help and walkthrough", "मदद और सैर")}
              data-tour="help"
            >
              <CircleHelp />
            </button>
            <LangToggle />
            {!user && (
              <Link href="/auth" className="btn secondary" style={{ minHeight: 40, marginLeft: 4 }}>
                {t("Sign in", "लॉग इन")}
              </Link>
            )}
          </header>
          <main id="content" key={path} className="content">
            {(area === "kitchen" || area === "market") && (
              <Link href="/fridge" className="btn leaf fridge-entry">
                <Refrigerator aria-hidden />
                {t("What can I make?", "क्या बना सकते हैं?")}
              </Link>
            )}
            {children}
          </main>
        </div>
        {!isFocus && (
          <nav className="tabbar" aria-label={t("Sections", "हिस्से")}>
            {tabs.map(({ href, icon: Icon, en, hi, tour }) =>
              href === "/record" ? (
                <Link
                  key={href}
                  href={href}
                  className="tab tab-record"
                  aria-current={active === href ? "page" : undefined}
                  data-tour={tour}
                >
                  <span className="record-dot">
                    <Icon aria-hidden />
                  </span>
                  {t(en, hi)}
                </Link>
              ) : (
                <Link
                  key={href}
                  href={href}
                  className="tab"
                  aria-current={active === href ? "page" : undefined}
                  data-tour={tour}
                >
                  <Icon aria-hidden />
                  {t(en, hi)}
                </Link>
              ),
            )}
          </nav>
        )}
      </div>
      <Tour />
    </BarCtx.Provider>
  );
}
