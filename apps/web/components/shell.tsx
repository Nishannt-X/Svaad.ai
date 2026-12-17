"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CircleHelp,
  CookingPot,
  Languages,
  Mic,
  ShoppingBasket,
  UserRound,
} from "lucide-react";
import { useKitchen } from "@/lib/kitchen-context";
import { write } from "@/lib/api";
import { Art, Brand, Cards, Heading } from "./common";
import { seeds } from "@/lib/recipes";
import { Tour } from "./spaces";

const destinations = [
  ["/kitchen", CookingPot, "Kitchen", "रसोई"],
  ["/session", Mic, "Record", "रिकॉर्ड"],
  ["/market", ShoppingBasket, "Market", "बाज़ार"],
  ["/library", BookOpen, "Shelf", "संग्रह"],
  ["/profile", UserRound, "Profile", "प्रोफ़ाइल"],
] as const;
function Language() {
  const { t, switchLang } = useKitchen();
  return (
    <button className="language" onClick={switchLang}>
      <Languages size={17} />
      {t("हिन्दी", "English")}
    </button>
  );
}
export function PublicShell({ children }: { children: React.ReactNode }) {
  const { t, user } = useKitchen();
  return (
    <div className="shell">
      <header className="mast">
        <Brand />
        <div className="mast-tools">
          <Language />
          <Link href={user ? "/kitchen" : "/auth"} className="btn nav-cta">
            {user ? t("My kitchen", "मेरी रसोई") : t("Sign in", "लॉग इन")}{" "}
            <ArrowUpRight size={16} />
          </Link>
        </div>
      </header>
      <main id="content">{children}</main>
      <footer>
        <Brand />
        <Link href="/tour">
          {t("Walk through the kitchen", "रसोई की सैर करें")} ↗
        </Link>
      </footer>
    </div>
  );
}
export function AppShell({ children }: { children: React.ReactNode }) {
  const { t, user } = useKitchen(),
    path = usePathname(),
    area = path.split("/")[1];
  const tab =
    (
      {
        book: "library",
        review: "session",
        publish: "library",
        detail: "market",
        checkout: "market",
        guide: "library",
        earnings: "profile",
        purchases: "library",
        tour: "kitchen",
      } as Record<string, string>
    )[area] || area;
  const active =
    destinations.find(([url]) => url === "/" + tab) || destinations[0];
  const nav = destinations.map(([url, Icon, en, hi]) => (
    <Link
      data-tour={en}
      aria-current={active[0] === url ? "page" : undefined}
      href={url}
      key={url}
    >
      <Icon size={21} />
      <span>{t(en, hi)}</span>
    </Link>
  ));
  return (
    <div className="workspace">
      <aside className="rail">
        <Brand />
        <nav aria-label={t("Kitchen navigation", "रसोई मेन्यू")}>{nav}</nav>
        <Link className="rail-help" href="/tour">
          <CircleHelp size={18} />
          {t("Kitchen walkthrough", "रसोई की सैर")}
        </Link>
      </aside>
      <div className="desk">
        <header className="contextbar">
          <Link
            aria-label={t("Back to kitchen", "रसोई लौटें")}
            href={path.includes("/", 1) ? active[0] : "/kitchen"}
          >
            <ArrowLeft size={18} />
          </Link>
          <b>{t(active[2], active[3])}</b>
          <Language />
          <Link href={user ? "/profile" : "/auth"}>
            {user?.name || t("Sign in", "लॉग इन")}
          </Link>
        </header>
        <main key={path} id="content">
          {children}
        </main>
      </div>
      <nav className="dock" aria-label={t("Kitchen tabs", "रसोई टैब")}>
        {nav}
      </nav>
      {area === "tour" && <Tour />}
    </div>
  );
}
export function Kitchen() {
  const { t, user, shelf } = useKitchen();
  const books = shelf.recipes.filter(
    (r) => r.visibility === "public" && !r.draft,
  );
  return (
    <section className="section">
      <Heading
        kicker={t("Your kitchen", "आपकी रसोई")}
        title={
          user
            ? t("Welcome, ", "स्वागत है, ") + user.name
            : t("Come into the kitchen.", "रसोई में आइए।")
        }
      />
      <div className="kitchen-banner">
        <div>
          <small>{t("Recipe studio", "रेसिपी स्टूडियो")}</small>
          <h2>{t("What's on the stove?", "चूल्हे पर क्या है?")}</h2>
          <Link className="btn primary" href="/session">
            <Mic />
            {t("Record a recipe", "रेसिपी रिकॉर्ड करें")}
          </Link>
        </div>
        <Art r={seeds[0]} />
      </div>
      <div className="section-head">
        <h2>{t("Open cookbooks", "खुली किताबें")}</h2>
        <Link href="/market">{t("Browse all", "सभी देखें")} ↗</Link>
      </div>
      <Cards recipes={books.slice(0, 3)} />
    </section>
  );
}
export function Profile() {
  const { t, user, refresh } = useKitchen();
  const router = useRouter();
  return (
    <section className="section narrow">
      <Heading
        kicker={t("Kitchen profile", "रसोई प्रोफ़ाइल")}
        title={user?.name || t("Guest kitchen", "अतिथि रसोई")}
      />
      <div className="paper profile-links">
        {[
          ["/earnings", "Cook earnings", "कमाई"],
          ["/purchases", "Purchased cookbooks", "खरीदी हुई किताबें"],
          ["/onboard", "Kitchen preferences", "रसोई की पसंद"],
          ["/tour", "Guided walkthrough", "निर्देशित सैर"],
        ].map(([url, en, hi]) => (
          <Link href={url} key={url}>
            {t(en, hi)} ↗
          </Link>
        ))}
        {user ? (
          <button
            className="btn secondary"
            onClick={async () => {
              write("user", null);
              await refresh();
              router.push("/");
            }}
          >
            {t("Sign out", "लॉग आउट")}
          </button>
        ) : (
          <Link href="/auth">{t("Sign in", "लॉग इन")}</Link>
        )}
      </div>
    </section>
  );
}
