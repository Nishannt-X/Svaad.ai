"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, BookOpen, Mic, Search, Volume2 } from "lucide-react";
import { api, apiUrl, confirmEmail, read, write } from "@/lib/api";
import { useKitchen } from "@/lib/kitchen-context";
import { dictate } from "@/lib/dictate";
import { speak } from "@/lib/media";
import { Art, Cards, Heading } from "./common";
import { Button } from "./ui/button";
import { seeds } from "@/lib/recipes";
export function Browse() {
  const { t, p, shelf } = useKitchen();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState(["", "", ""]);
  const books = shelf.recipes.filter(
    (r) => r.visibility === "public" && !r.draft,
  );
  const keys = ["region", "category", "diet"] as const;
  const matches = books.filter(
    (r) =>
      [...r.title, ...r.cook, ...r.region]
        .join(" ")
        .toLowerCase()
        .includes(q.toLowerCase()) &&
      keys.every((key, i) => !filter[i] || r[key][0] === filter[i]),
  );
  return (
    <section className="section">
      <Heading
        kicker={t("The marketplace", "बाज़ार")}
        title={t("Home kitchens, open books.", "घर की रसोई, खुली किताबें।")}
      />
      <div className="collection-bar">
        {[
          ["", "All books", "सभी किताबें"],
          ["Breakfast", "Morning table", "नाश्ते की मेज़"],
          ["Side dish", "On the side", "साथ की थाली"],
          ["Pickle", "Pickle cupboard", "अचार की अलमारी"],
        ].map(([v, en, hi]) => (
          <button
            key={en}
            aria-pressed={filter[1] === v}
            onClick={() => setFilter(["", v, ""])}
          >
            {t(en, hi)}
          </button>
        ))}
      </div>
      <div className="filters">
        <label className="search">
          <Search size={19} />
          <input
            aria-label={t("Find a recipe", "रेसिपी खोजें")}
            placeholder={t("Search recipes or cooks", "रेसिपी या रसोइया खोजें")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        {keys.map((key, i) => (
          <select
            key={key}
            aria-label={key}
            value={filter[i]}
            onChange={(e) =>
              setFilter(filter.map((v, j) => (i === j ? e.target.value : v)))
            }
          >
            <option value="">
              {
                [
                  t("All regions", "सभी क्षेत्र"),
                  t("All dishes", "सभी व्यंजन"),
                  t("All diets", "सभी आहार"),
                ][i]
              }
            </option>
            {[...new Map(books.map((r) => [r[key][0], p(r[key])])).entries()]
              .filter(([v]) => v)
              .map(([v, label]) => (
                <option value={v} key={v}>
                  {label}
                </option>
              ))}
          </select>
        ))}
      </div>
      {matches.length ? (
        <Cards recipes={matches} />
      ) : (
        <p>
          {t(
            "No recipes match these filters.",
            "इन फ़िल्टर में कोई रेसिपी नहीं मिली।",
          )}
        </p>
      )}
    </section>
  );
}
export function Auth({
  onboard,
  initialSignup = false,
}: {
  onboard: boolean;
  initialSignup?: boolean;
}) {
  const { t, lang, switchLang, refresh } = useKitchen();
  const router = useRouter();
  const { user } = useKitchen();
  const [chosenRole, setRole] = useState<string>();
  const role =
    chosenRole ||
    (typeof window !== "undefined" && user
      ? read("role." + user.id, "cook")
      : "cook");
  const [signup, setSignup] = useState(initialSignup),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [confirm, setConfirm] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const data = new FormData(e.currentTarget);
    try {
      const email = String(data.get("email"));
      if (confirm) await confirmEmail(email, String(data.get("code")));
      await api.authenticate(
        signup && !confirm,
        email,
        String(data.get("password")),
        String(data.get("name") || ""),
      );
      await refresh();
      const next = new URLSearchParams(location.search).get("next");
      router.push(
        next?.startsWith("/") && !next.startsWith("//")
          ? next
          : signup
            ? "/onboard"
            : "/kitchen",
      );
    } catch (err) {
      if (err instanceof Error && err.message === "CONFIRM_EMAIL")
        setConfirm(true);
      else setError(String(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="split section">
      <div className="print-card">
        <Art r={seeds[1]} />
      </div>
      <div className="form-panel">
        <Heading
          kicker={t("Your kitchen", "आपकी रसोई")}
          title={
            onboard
              ? t("Make yourself at home.", "अपनी रसोई में स्वागत है।")
              : signup
                ? t("Start your kitchen.", "अपनी रसोई शुरू करें।")
                : t("Welcome back.", "फिर से स्वागत है।")
          }
        />
        {onboard ? (
          <>
            <p>
              {t(
                "Choose the language you like to cook in.",
                "अपनी रसोई की भाषा चुनें।",
              )}
            </p>
            <div className="choice-row">
              {(["en", "hi"] as const).map((l) => (
                <button
                  key={l}
                  aria-pressed={l === lang}
                  onClick={() => {
                    if (lang !== l) switchLang();
                  }}
                >
                  {l === "hi" ? "हिन्दी" : "English"}
                </button>
              ))}
            </div>
            <fieldset>
              <legend>
                {t("What brings you here?", "आप क्या करना चाहते हैं?")}
              </legend>
              <div className="choice-row">
                {[
                  ["cook", "I cook", "मैं पकाता हूँ"],
                  ["learn", "I want to learn", "मुझे सीखना है"],
                  [
                    "family",
                    "I record for an elder",
                    "मैं परिवार की रेसिपी रिकॉर्ड करता हूँ",
                  ],
                ].map(([id, en, hi]) => (
                  <button
                    key={id}
                    aria-pressed={role === id}
                    onClick={() => setRole(id)}
                  >
                    {t(en, hi)}
                  </button>
                ))}
              </div>
            </fieldset>
            <p>
              {t(
                "Ask the cook before recording. A new book is private until its owner shares it.",
                "रिकॉर्ड करने से पहले अनुमति लें। नई किताब निजी रहती है, जब तक आप उसे साझा न करें।",
              )}
            </p>
            <div className="actions">
              <Link
                className="btn primary"
                href={role === "learn" ? "/market" : "/session"}
                onClick={() => write("role." + user?.id, role)}
              >
                {role === "learn"
                  ? t("Find a cookbook", "किताब खोजें")
                  : t("Enter the studio", "स्टूडियो खोलें")}
              </Link>
              <Link
                className="btn secondary"
                href="/tour"
                onClick={() => write("role." + user?.id, role)}
              >
                {t("Show me around", "मुझे सैर कराएँ")}
              </Link>
            </div>
          </>
        ) : (
          <form onSubmit={submit}>
            {signup && (
              <label>
                {t("Your name", "आपका नाम")}
                <input required name="name" autoComplete="name" />
              </label>
            )}
            <label>
              {t("Email", "ईमेल")}
              <input name="email" type="email" required autoComplete="email" />
            </label>
            <label>
              {t("Password", "पासवर्ड")}
              <input
                name="password"
                required
                minLength={signup ? 8 : 1}
                type="password"
                autoComplete={signup ? "new-password" : "current-password"}
              />
            </label>
            {confirm && (
              <label>
                {t("Code from your email", "ईमेल का कोड")}
                <input name="code" required autoComplete="one-time-code" />
              </label>
            )}
            {error && <p role="alert">{error}</p>}
            <Button disabled={busy}>
              {busy
                ? t("Please wait…", "प्रतीक्षा करें…")
                : confirm
                  ? t("Verify email", "ईमेल सत्यापित करें")
                  : signup
                    ? t("Create account", "खाता बनाएँ")
                    : t("Sign in", "लॉग इन")}{" "}
              <ArrowRight size={18} />
            </Button>
            <Button
              variant="quiet"
              type="button"
              onClick={() => {
                setSignup(!signup);
                setConfirm(false);
                setError("");
              }}
            >
              {signup
                ? t("Already have an account? Sign in", "खाता है? लॉग इन करें")
                : t("New here? Create an account", "पहली बार? खाता बनाएँ")}
            </Button>
            {!apiUrl && (
              <p className="note">
                {t(
                  "Demo accounts stay in this browser.",
                  "डेमो खाते इसी ब्राउज़र में रहते हैं।",
                )}
              </p>
            )}
          </form>
        )}
      </div>
    </section>
  );
}
export function Library({ tab }: { tab: string }) {
  const { t, p, user, shelf, refresh } = useKitchen();
  const router = useRouter();
  const id = user?.id || "guest";
  const sales = shelf.purchases.filter((s) => s.seller === id);
  const mine = shelf.recipes.filter((r) => r.owner === id),
    purchases = shelf.recipes.filter((r) =>
      shelf.purchases.some((s) => s.book === r.id && s.buyer === id),
    );
  return (
    <section className="section">
      <Heading
        kicker={t("My kitchen", "मेरी रसोई")}
        title={
          tab === "earnings"
            ? t("Cook earnings", "रसोई की कमाई")
            : tab === "purchases"
              ? t("Purchased books", "खरीदी हुई किताबें")
              : t("Your recipe shelf", "आपकी रेसिपी की अलमारी")
        }
      />
      <div className="tabs">
        {[
          ["library", t("My recipes", "मेरी रेसिपी")],
          ["purchases", t("Purchases", "खरीदारी")],
          ["earnings", t("Earnings", "कमाई")],
        ].map(([href, label]) => (
          <Link
            key={href}
            aria-current={tab === href ? "page" : undefined}
            href={"/" + href}
          >
            {label}
          </Link>
        ))}
      </div>
      {tab === "earnings" ? (
        <section className="paper">
          <small>{t("Cook’s share · 80%", "रसोइये का हिस्सा · ८०%")}</small>
          <h2>
            ₹
            {shelf.earnings?.payoutInr ??
              sales.reduce((a, s) => a + s.price, 0) * 0.8}
          </h2>
          <p>
            {shelf.earnings?.salesCount ?? sales.length}{" "}
            {t("demo sales", "डेमो बिक्री")}
          </p>
          <figure className="share-chart">
            <figcaption>
              {t("For every ₹100 sale", "हर ₹१०० की बिक्री पर")}
            </figcaption>
            <div aria-hidden="true">
              <i />
              <i />
            </div>
            <p>
              {t(
                "₹80 to the cook · ₹20 platform share",
                "₹८० रसोइये को · ₹२० प्लेटफ़ॉर्म को",
              )}
            </p>
          </figure>
          {sales.map((s) => (
            <p key={s.buyer + s.book}>
              {p(
                shelf.recipes.find((r) => r.id === s.book)?.title || [
                  "Recipe",
                  "रेसिपी",
                ],
              )}{" "}
              · ₹{s.price}
            </p>
          ))}
        </section>
      ) : (
        <>
          {(tab === "library" ? mine : purchases).length ? (
            <Cards recipes={tab === "library" ? mine : purchases} />
          ) : (
            <div className="empty">
              <BookOpen />
              <h2>
                {tab === "library"
                  ? t(
                      "Your first recipe starts here.",
                      "पहली रेसिपी यहाँ से शुरू करें।",
                    )
                  : t(
                      "Your purchased books will appear here.",
                      "खरीदी हुई किताबें यहाँ दिखेंगी।",
                    )}
              </h2>
            </div>
          )}
          <Link
            className="btn primary"
            href={tab === "library" ? "/session" : "/market"}
          >
            {tab === "library" ? <Mic size={18} /> : <BookOpen size={18} />}{" "}
            {tab === "library"
              ? t("Record a recipe", "रेसिपी रिकॉर्ड करें")
              : t("Browse books", "किताबें देखें")}
          </Link>
        </>
      )}
      {user && (
        <div>
          <Button
            variant="quiet"
            onClick={async () => {
              write("user", null);
              await refresh();
              router.push("/");
            }}
          >
            {t("Sign out", "लॉग आउट")}
          </Button>
        </div>
      )}
    </section>
  );
}
export function Tour() {
  const { t, lang } = useKitchen();
  const [step, setStep] = useState(0);
  const recorder = useRef<(() => void) | null>(null);
  const [voiceNote, setVoiceNote] = useState("");
  useEffect(
    () => () => {
      recorder.current?.();
      window.speechSynthesis?.cancel();
    },
    [],
  );
  useEffect(() => {
    const target = ["Record", "Market", "Shelf"][step];
    const nodes = document.querySelectorAll('[data-tour="' + target + '"]');
    nodes.forEach((n) => n.classList.add("spotlight"));
    return () => nodes.forEach((n) => n.classList.remove("spotlight"));
  }, [step]);
  const pages = [
    [
      t("Speak while you cook", "पकाते समय बोलें"),
      t(
        "Tell Svaad what goes into the pot. Speak Hindi, Hinglish or English. It asks when a detail is missing.",
        "स्वाद को बताएँ कि बर्तन में क्या डाल रहे हैं। हिंदी, हिंग्लिश या अंग्रेज़ी बोलें। कुछ छूटने पर वह पूछेगा।",
      ),
    ],
    [
      t("Explore the market", "बाज़ार देखें"),
      t(
        "Open Market to explore cooks by region and preview their books.",
        "क्षेत्र के अनुसार रसोइयों की किताबें देखने के लिए बाज़ार खोलें।",
      ),
    ],
    [
      t("Open your family book", "अपनी किताब खोलें"),
      t(
        "Review the ingredients and open the bilingual book. Keep it private, share it with family, or set a price.",
        "सामग्री जाँचें और दो भाषाओं की किताब खोलें। इसे निजी रखें, परिवार से बाँटें या मूल्य तय करें।",
      ),
    ],
  ];
  return (
    <section
      className="tour-panel"
      aria-label={t("Guided walkthrough", "निर्देशित परिचय")}
    >
      <Link
        className="tour-close"
        href="/kitchen"
        aria-label={t("Close tour", "सैर बंद करें")}
      >
        ×
      </Link>
      <div>
        <Heading
          kicker={
            t("Guided walkthrough", "निर्देशित परिचय") +
            " · " +
            (step + 1) +
            " / 3"
          }
          title={pages[step][0]}
        />
        <p>{pages[step][1]}</p>
        <Button
          variant="secondary"
          onClick={() => speak(pages[step].join(". "), lang)}
        >
          <Volume2 />
          {t("Read aloud", "सुनाएँ")}
        </Button>
        <Button
          variant="quiet"
          onClick={() => {
            const help = t(
              "Say “next”, “back”, or “repeat”.",
              "“आगे”, “पीछे” या “दोहराएँ” बोलें।",
            );
            setVoiceNote(help);
            window.speechSynthesis?.cancel();
            recorder.current?.();
            recorder.current = dictate(
              lang,
              (words) => {
                const command = words
                  .toLowerCase()
                  .trim()
                  .replace(/[.!।]/g, "");
                let target = step;
                if (["next", "आगे"].includes(command))
                  target = Math.min(2, step + 1);
                else if (["back", "पीछे"].includes(command))
                  target = Math.max(0, step - 1);
                else if (!["repeat", "दोहराएँ", "दोहराएं"].includes(command)) {
                  setVoiceNote(help);
                  return;
                }
                setStep(target);
                speak(pages[target].join(". "), lang);
                setVoiceNote("");
              },
              () =>
                setVoiceNote(
                  t(
                    "Use the buttons below. Voice input is unavailable.",
                    "नीचे दिए बटन इस्तेमाल करें। आवाज़ उपलब्ध नहीं है।",
                  ),
                ),
            );
          }}
        >
          <Mic />
          {t("Voice controls", "बोलकर चलाएँ")}
        </Button>
        {voiceNote && <p role="status">{voiceNote}</p>}
        <div className="actions">
          {step > 0 && (
            <Button variant="quiet" onClick={() => setStep(step - 1)}>
              {t("Back", "पीछे")}
            </Button>
          )}
          {step < 2 ? (
            <Button
              onClick={() => {
                window.speechSynthesis?.cancel();
                setStep(step + 1);
              }}
            >
              {t("Next", "आगे")} <ArrowRight />
            </Button>
          ) : (
            <Link className="btn primary" href="/session">
              {t("Try a kitchen session", "रसोई सत्र आज़माएँ")}
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}
