"use client";
import { BookIcon as BookOpen } from "@/components/ui/book-icon";
/**
 * What Svaad understood. The cook checks the notebook and answers anything
 * still missing by voice. Answers are stored in her words, marked "said".
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Mic, RotateCcw, Sparkles, Square } from "lucide-react";
import type { Bilingual, OpenQuestion, RecipeLedger, Review as ReviewInfo } from "@svaad/contracts";
import { checkQuestionId, kitchenSense } from "@svaad/contracts/kitchen-sense";
import { client } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import { canListen, listen } from "@/lib/session/media";
import type { Book } from "@/lib/model";
import { TopBar } from "@/components/shell/app-shell";
import { NutritionCard, useNutrition } from "@/components/health/nutrition";
import { Khata } from "./khata";

/** What Svaad's second look at the session found and fixed. */
function LookBack({ look }: { look: ReviewInfo }) {
  const { t } = useApp();
  if (look.status === "failed") return null;
  if (look.status === "running")
    return (
      <section className="rv-look" role="status">
        <Sparkles aria-hidden className="rv-look-spin" />
        <div>
          <h2 className="display">{t("Svaad is reviewing your session…", "Svaad आपका सत्र दोबारा देख रहा है…")}</h2>
          <p>{t("It is listening and looking again for anything it missed. You can keep checking meanwhile.", "जो छूट गया हो, उसे फिर से सुनकर और देखकर ढूँढ रहा है। तब तक आप जाँचती रहिए।")}</p>
        </div>
      </section>
    );
  return (
    <section className="rv-look done">
      <Sparkles aria-hidden />
      <div>
        <h2 className="display">
          {look.fixes.length
            ? t(`Svaad's second look: ${look.fixes.length} fix${look.fixes.length > 1 ? "es" : ""}`, `Svaad की दूसरी नज़र: ${look.fixes.length} सुधार`)
            : t("Svaad looked again: nothing to fix", "Svaad ने दोबारा देखा: कुछ सुधारना नहीं")}
        </h2>
        {look.fixes.length > 0 && (
          <ul>
            {look.fixes.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export function Review({ id }: { id: string }) {
  const { t, b, user } = useApp();
  const router = useRouter();
  const book = useLoad(() => client.book(id), [id, user?.id]);
  const [ledger, setLedger] = useState<RecipeLedger | null>(null);
  const [busy, setBusy] = useState(false);
  const [look, setLook] = useState<ReviewInfo | null>(null);
  const [writing, setWriting] = useState(false);
  const nutrition = useNutrition(id, ledger && !writing ? ledger.version : null);

  useEffect(() => {
    if (!book.data) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLedger(book.data.ledger);
    setLook(book.data.review ?? null);
    setWriting(!!book.data.finishing);
  }, [book.data]);

  // While Svaad looks over the session again, check back for its fixes.
  // The write-up right after the call takes seconds; the review takes minutes.
  const running = look?.status === "running";
  useEffect(() => {
    if (!running && !writing) return;
    const timer = setInterval(
      async () => {
        const fresh = await client.book(id).catch(() => null);
        if (!fresh) return;
        if (writing && !fresh.finishing) {
          setWriting(false);
          setLedger(fresh.ledger);
        }
        if (running && fresh.review?.status !== "running") {
          setLook(fresh.review ?? null);
          setLedger(fresh.ledger);
        }
      },
      writing ? 3000 : 8000,
    );
    return () => clearInterval(timer);
  }, [running, writing, id]);

  useEffect(() => {
    if (book.data && book.data.access !== "owner") router.replace(`/book/${id}`);
  }, [book.data, id, router]);

  if (book.loading || !ledger)
    return book.error || (!book.loading && !book.data) ? (
      <div className="rv">
        <TopBar title={t("Review", "जाँचें")} back="/record" />
        <h1 className="display h2">{t("This recipe could not be found.", "यह रेसिपी नहीं मिली।")}</h1>
        <Link href="/record" className="btn primary">{t("Record a recipe", "रेसिपी रिकॉर्ड करें")}</Link>
      </div>
    ) : (
      <div className="content" role="status" aria-label={t("Loading", "लोड हो रहा है")}>
        <div className="skeleton" style={{ height: 320 }} />
      </div>
    );

  const missing = ledger.ingredients.filter((i) => i.quantity.provenance === "missing");
  const openQs = ledger.openQuestions.filter(
    (q) => (q.status === "open" || q.status === "asked") && !q.check && !missing.some((m) => m.id === q.refId),
  );

  const persist = async (next: RecipeLedger) => {
    setLedger(next);
    try {
      const saved: Book = await client.saveLedger(id, next);
      setLedger(saved.ledger);
    } catch (e) {
      book.reload();
      throw e;
    }
  };

  const fill = async (ingredientId: string, text: string) => {
    const next = structuredClone(ledger);
    const i = next.ingredients.find((x) => x.id === ingredientId);
    if (!i) return;
    // Her words, marked as said. No number is guessed from them.
    i.quantity = { ...i.quantity, text, provenance: "said", evidence: { sessionId: null, t: null, words: text, frameKey: null, via: "cook", at: new Date().toISOString() } };
    for (const q of next.openQuestions) if (q.refId === ingredientId) q.status = "answered";
    await persist(next);
  };

  const dismiss = async (questionId: string) => {
    const next = structuredClone(ledger);
    const q = next.openQuestions.find((x) => x.id === questionId);
    if (q) q.status = "dismissed";
    await persist(next);
  };

  /** A kitchen-sense doubt settled by the cook: "that's right" or skipped. The amount itself is never changed here. */
  const settle = async (d: SenseDoubt, status: "answered" | "dismissed") => {
    const next = structuredClone(ledger);
    const q = next.openQuestions.find((x) => x.id === d.id);
    if (q) q.status = status;
    else next.openQuestions.push({ ...d.question, status });
    await persist(next);
  };

  const makeBook = async () => {
    if (
      missing.length &&
      !window.confirm(
        t(
          `${missing.length} amount${missing.length > 1 ? "s are" : " is"} still missing. Make the book anyway? They will show as missing.`,
          `${missing.length} मात्रा अभी बाकी है। फिर भी किताब बनाएँ? वह "बाकी" दिखेगी।`,
        ),
      )
    )
      return;
    setBusy(true);
    try {
      if (ledger.status !== "complete") await persist({ ...ledger, status: "complete" });
      router.push(`/book/${id}`);
    } catch {
      setBusy(false);
    }
  };

  return (
    <div className="rv">
      <TopBar title={t("What Svaad understood", "Svaad ने क्या समझा")} back="/shelf?tab=drafts" />
      <header className="rv-head">
        <p className="label">{t("Check your recipe", "अपनी रेसिपी जाँचिए")}</p>
        <h1 className="display h1">{b(ledger.dish.name) || t("Your recipe", "आपकी रेसिपी")}</h1>
        {ledger.dish.name.hi && ledger.dish.name.en && (
          <p className="rv-alt">{t(ledger.dish.name.hi, ledger.dish.name.en)}</p>
        )}
        <p className="lede">
          {missing.length
            ? t(
                "Everything below is in your words. Answer what is missing by voice, then make the book.",
                "नीचे सब आपके शब्दों में है। जो बाकी है, बोलकर बताइए, फिर किताब बनाइए।",
              )
            : t("Everything below is in your words. Nothing is missing.", "नीचे सब आपके शब्दों में है। कुछ भी बाकी नहीं।")}
        </p>
      </header>

      <div className="rv-grid">
        <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
          {writing && (
            <section className="rv-look" role="status">
              <Sparkles aria-hidden className="rv-look-spin" />
              <div>
                <h2 className="display">{t("Svaad is writing up your recipe…", "Svaad आपकी रेसिपी लिख रहा है…")}</h2>
                <p>{t("It will be ready in a few seconds.", "कुछ ही सेकंड में तैयार हो जाएगी।")}</p>
              </div>
            </section>
          )}
          {look && <LookBack look={look} />}
          <Link href={`/understood/${id}`} className="rv-trace">
            <Sparkles aria-hidden />
            {t("How Svaad understood it: every moment, every check", "Svaad ने कैसे समझा: हर पल, हर जाँच")}
          </Link>
          {(missing.length > 0 || openQs.length > 0) && (
            <section className="rv-missing" aria-label={t("Still missing", "अभी बाकी")}>
              <h2 className="display">{t("Still missing", "अभी बाकी")}</h2>
              <p>{t("Tap the microphone and say the amount the way you would.", "माइक दबाइए और जैसे आप बताती हैं, वैसे मात्रा बोलिए।")}</p>
              {missing.map((i) => (
                <VoiceFill key={i.id} label={b(i.name)} hint={i.quantity.text ? `“${i.quantity.text}”` : undefined} onText={(text) => fill(i.id, text)} />
              ))}
              {openQs.map((q) => (
                <div className="rv-fill" key={q.id}>
                  <span>{b(q.question)}</span>
                  <button className="btn quiet" onClick={() => dismiss(q.id)}>
                    {t("Skip", "छोड़ें")}
                  </button>
                </div>
              ))}
            </section>
          )}
          <KitchenSense ledger={ledger} onSettle={settle} />
          <section className="card rv-card">
            <Khata ledger={ledger} compact />
          </section>
        </div>
        <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
          <aside className="card rv-card" aria-label={t("Story", "कहानी")}>
            <h2 className="display h3">{t("In your words", "आपके शब्दों में")}</h2>
            {ledger.story ? <p>{b(ledger.story)}</p> : null}
            {ledger.dish.description ? <p className="muted">{b(ledger.dish.description)}</p> : null}
            {!ledger.story && !ledger.dish.description && (
              <p className="muted">
                {t(
                  "When you share a memory about this dish, Svaad keeps it for the first page of the book.",
                  "इस पकवान से जुड़ी कोई याद बताएँगी, तो Svaad उसे किताब के पहले पन्ने के लिए रख लेगा।",
                )}
              </p>
            )}
            <Link href={`/record/${id}`} className="btn secondary block" style={{ marginTop: 8 }}>
              <RotateCcw aria-hidden />
              {t("Continue recording", "रिकॉर्डिंग जारी रखें")}
            </Link>
          </aside>
          {nutrition && <NutritionCard n={nutrition} />}
        </div>
      </div>

      <div className="rv-actions">
        <button className="btn primary big" onClick={makeBook} disabled={busy}>
          <BookOpen aria-hidden />
          {busy ? t("Making the book", "किताब बन रही है") : t("Make my book", "मेरी किताब बनाइए")}
        </button>
      </div>
    </div>
  );
}

interface SenseDoubt {
  id: string;
  text: Bilingual;
  why: string;
  /** The open question this doubt is (or becomes, once settled). */
  question: OpenQuestion;
}

/**
 * Kitchen sense: things in the recipe that do not seem to make kitchen sense,
 * as polite doubts with the reason. Doubts saved during the call come from the
 * ledger; the same pure checker also runs here, so demo and sample books get
 * them too. Settling one never changes an amount: to change it, the cook
 * continues recording or edits the notebook.
 */
function KitchenSense({ ledger, onSettle }: { ledger: RecipeLedger; onSettle: (d: SenseDoubt, status: "answered" | "dismissed") => Promise<void> }) {
  const { t, b } = useApp();
  const doubts = useMemo<SenseDoubt[]>(() => {
    const open = (q: OpenQuestion) => q.status === "open" || q.status === "asked";
    const saved = ledger.openQuestions.filter((q) => q.check && open(q)).map((q) => ({ id: q.id, text: q.question, why: q.check!.why, question: q }));
    const fresh = kitchenSense(ledger, { final: true })
      .filter((c) => !ledger.openQuestions.some((q) => q.id === checkQuestionId(c) || (c.refId && q.refId === c.refId && open(q))))
      .map((c) => {
        const id = checkQuestionId(c);
        return { id, text: c.text, why: c.why, question: { id, about: c.about, refId: c.refId, question: c.text, status: "open" as const, askedCount: 0, check: { severity: c.severity, why: c.why, source: "rules" as const } } };
      });
    return [...saved, ...fresh];
  }, [ledger]);
  if (!doubts.length) return null;
  return (
    <section className="rv-missing" aria-label={t("Kitchen sense", "रसोई की समझ")}>
      <h2 className="display">{t("Kitchen sense", "रसोई की समझ")}</h2>
      <p>
        {t(
          "A few things looked unusual. If they are right, say so; to change an amount, continue recording or edit the notebook.",
          "कुछ बातें अलग लगीं। सही हैं तो बता दीजिए; मात्रा बदलनी हो तो रिकॉर्डिंग जारी रखिए या नोटबुक में बदलिए।",
        )}
      </p>
      {doubts.map((d) => (
        <div className="rv-fill" key={d.id}>
          <span>
            {b(d.text)}
            <small>{d.why}</small>
          </span>
          <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className="btn secondary" onClick={() => void onSettle(d, "answered")}>
              {t("That's right", "यह सही है")}
            </button>
            <button className="btn quiet" onClick={() => void onSettle(d, "dismissed")}>
              {t("Skip", "छोड़ें")}
            </button>
          </span>
        </div>
      ))}
    </section>
  );
}

function VoiceFill({ label, hint, onText }: { label: string; hint?: string; onText: (text: string) => Promise<void> }) {
  const { t, lang } = useApp();
  const [on, setOn] = useState(false);
  const [heard, setHeard] = useState("");
  const [typing, setTyping] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const start = () => {
    if (!canListen()) {
      setTyping(true);
      return;
    }
    setOn(true);
    setHeard("");
    stop.current = listen(
      lang,
      (text, final) => {
        setHeard(text);
        if (final && text.trim()) {
          stop.current?.();
          setOn(false);
          void onText(text.trim());
        }
      },
      () => {
        setOn(false);
        setTyping(true);
      },
    );
  };

  return (
    <div className="rv-fill">
      <span>
        {label}
        <small>{on ? heard || t("Listening…", "सुन रहे हैं…") : hint || t("Amount not said yet", "मात्रा अभी नहीं बताई")}</small>
      </span>
      {typing ? (
        <form
          style={{ display: "flex", gap: 6 }}
          onSubmit={(e) => {
            e.preventDefault();
            const v = new FormData(e.currentTarget).get("q")?.toString().trim();
            if (v) void onText(v);
          }}
        >
          <input name="q" className="input" style={{ minHeight: 48, width: 140 }} aria-label={t(`Amount of ${label}`, `${label} की मात्रा`)} />
          <button className="btn primary">{t("Save", "सहेजें")}</button>
        </form>
      ) : (
        <button
          className={"rv-mic" + (on ? " on" : "")}
          onClick={() => {
            if (on) {
              stop.current?.();
              setOn(false);
            } else start();
          }}
          aria-label={on ? t("Stop listening", "सुनना बंद करें") : t(`Say the amount of ${label}`, `${label} की मात्रा बोलिए`)}
        >
          {on ? <Square /> : <Mic />}
        </button>
      )}
    </div>
  );
}
