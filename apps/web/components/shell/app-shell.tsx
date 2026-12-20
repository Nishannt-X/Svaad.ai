"use client";
import { BookIcon as BookOpen } from "@/components/ui/book-icon";
/**
 * Signed-in application shell. Phones get a bottom tab bar with a raised
 * record button; desktops get a side rail. A section's header shows the
 * Svaad mark (the page has its own heading); a nested screen shows a back
 * arrow and its title instead, because the tabs and rail already move
 * between sections. Each page sets these through <TopBar>. Live session and cook-along run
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
  ChevronLeft,
  CircleHelp,
  CookingPot,
  Mic,
  Refrigerator,
  ShoppingBasket,
  UserRound,
  Wallet,
} from "lucide-react";
import { useApp } from "@/lib/app";
import { Brand } from "./brand";
import { AccountMenu } from "./account-menu";
import { Tour, startTour } from "@/components/tour/tour";

const tabs = [
  { href: "/kitchen", icon: CookingPot, en: "Kitchen", hi: "रसोई", tour: "tab-kitchen" },
  { href: "/fridge", icon: Refrigerator, en: "Fridge", hi: "फ़्रिज", tour: "tab-fridge" },
  { href: "/record", icon: Mic, en: "Record", hi: "रिकॉर्ड", tour: "tab-record" },
  { href: "/market", icon: ShoppingBasket, en: "Market", hi: "बाज़ार", tour: "tab-market" },
  { href: "/shelf", icon: BookOpen, en: "Shelf", hi: "किताबें", tour: "tab-shelf" },
  { href: "/me", icon: UserRound, en: "Profile", hi: "प्रोफ़ाइल", tour: "tab-me" },
] as const;
const navigationTabs = tabs.filter((tab) => tab.href !== "/me");

const tabFor: Record<string, string> = {
  kitchen: "/kitchen",
  fridge: "/fridge",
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

/**
 * Switches between Hindi and English. `compact` (the app header) is a fixed
 * circle with one letter of the language it switches to, अ or A, so its
 * shape never changes; the full name stays in the accessible label.
 */
export function LangToggle({ compact = false }: { compact?: boolean }) {
  const { lang, toggleLang } = useApp();
  const label = lang === "hi" ? "Switch to English" : "हिन्दी में देखें";
  return (
    <button
      className={compact ? "lang-toggle lang-toggle-compact" : "lang-toggle"}
      onClick={toggleLang}
      lang={lang === "hi" ? "en" : "hi"}
      aria-label={label}
      title={compact ? label : undefined}
      data-tour="lang"
    >
      {compact ? <span aria-hidden>{lang === "hi" ? "A" : "अ"}</span> : lang === "hi" ? "English" : "हिन्दी"}
    </button>
  );
}

export function AccountLink({ primary = false }: { primary?: boolean }) {
  const { ready, user, t } = useApp();
  const path = usePathname();
  if (!ready) return null;
  if (!user) {
    if (path === "/auth") return null;
    return (
      <Link href="/auth" className={`btn account-link ${primary ? "primary" : "secondary"}`}>
        {t("Sign in", "लॉग इन")}
      </Link>
    );
  }
  const name = user.name.trim() || t("Profile", "प्रोफ़ाइल");
  return (
    <Link href="/me" className="btn secondary account-link" title={name}
      aria-label={t(`${name}’s profile`, `${name} की प्रोफ़ाइल`)}>
      <UserRound aria-hidden size={18} />
      <span>{name}</span>
    </Link>
  );
}

/**
 * True once the page's own heading (the first h1 in the content) has scrolled
 * up under the header, so the header can take over the title. A page with no
 * heading (still loading, or none at all) counts as gone after a short pause,
 * so a quick load does not flash the title in and out.
 */
function useHeadingGone(path: string) {
  // Keyed by page, so a reading from the previous page never leaks into the next.
  const [state, setState] = useState({ path, gone: false });
  useEffect(() => {
    const setGone = (gone: boolean) => setState({ path, gone });
    let frame = 0;
    let none: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      frame = 0;
      const heading = document.querySelector("#content h1");
      if (!heading) {
        none ??= setTimeout(() => setGone(!document.querySelector("#content h1")), 400);
        return;
      }
      clearTimeout(none);
      none = undefined;
      const bar = document.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 60;
      setGone(heading.getBoundingClientRect().bottom <= bar + 2);
    };
    const schedule = () => { frame ||= requestAnimationFrame(check); };
    schedule();
    const content = document.getElementById("content");
    const watch = new MutationObserver(schedule);
    if (content) watch.observe(content, { childList: true, subtree: true });
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(none);
      watch.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [path]);
  return state.path === path && state.gone;
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { t } = useApp();
  const [bar, setBar] = useState<Bar>({});
  const [scrolled, setScrolled] = useState(false);
  const headingGone = useHeadingGone(path);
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
  // Only nested screens go back; the tabs and rail handle the sections.
  const back = bar.back ?? (depth > 1 ? active : undefined);
  // An empty page title (an unnamed draft) falls back to the section name, never a bare arrow.
  const headerTitle = back ? (bar.title || t(activeTab.en, activeTab.hi)) : "";

  return (
    <BarCtx.Provider value={setBar}>
      <a href="#content" className="skip">
        {t("Skip to content", "सामग्री पर जाएँ")}
      </a>
      <div className={"app " + (isFocus ? "" : "with-chrome")}>
        {!isFocus && (
          <aside className="rail" aria-label={t("Main", "मुख्य")}>
            <Brand href="/kitchen" />
            <Link href="/record" className="btn primary block rail-record" data-tour="rail-record">
              <Mic />
              {t("Record a recipe", "रेसिपी रिकॉर्ड करें")}
            </Link>
            <nav aria-label={t("Sections", "हिस्से")}>
              {navigationTabs
                .filter((x) => x.href !== "/record" && x.href !== "/fridge")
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
              <>
                <Link href={back} className="btn quiet icon topbar-back" aria-label={t("Back", "वापस")}>
                  <ChevronLeft className="back-chevron" />
                </Link>
                {/* Shown only once the page's own heading has scrolled away. */}
                <div className="topbar-title" data-shown={headingGone} aria-hidden={!headingGone}>{headerTitle}</div>
              </>
            ) : (
              <span className="mobile-brand">
                <Brand href="/kitchen" />
              </span>
            )}
            <span className="topbar-spacer" aria-hidden />
            {bar.actions}
            <LangToggle compact />
            <AccountMenu />
          </header>
          <main id="content" key={path} className="content">
            {area === "market" && depth === 1 && (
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
            {navigationTabs.map(({ href, icon: Icon, en, hi, tour }) =>
              href === "/record" ? (
                <Link
                  key={href}
                  href="/record/new"
                  className="tab tab-record"
                  aria-current={(area === "record" && depth > 1) || area === "review" ? "page" : undefined}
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
                  href={href === "/kitchen" ? "/record" : href}
                  className="tab"
                  aria-current={
                    (href === "/kitchen" ? path === "/record" || active === "/kitchen" : active === href)
                      ? "page"
                      : undefined
                  }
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
