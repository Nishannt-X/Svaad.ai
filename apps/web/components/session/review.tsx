"use client";
import { BookIcon as BookOpen } from "@/components/ui/book-icon";
/**
 * What Svaad understood. Live recordings clarify recipe details in the session.
 * The review shows the notebook and lets the cook continue recording.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Mic, RotateCcw, Sparkles, Square } from "lucide-react";
import type { Bilingual, OpenQuestion, RecipeLedger, Review as ReviewInfo } from "@svaad/contracts";
import { FEEDBACK_TEXT_MAX, type FeedbackTheme } from "@svaad/contracts";
import { feedbackLabels } from "@/lib/guide/feedback";
import { checkQuestionId, kitchenSense } from "@svaad/contracts/kitchen-sense";
import { ApiError, client } from "@/lib/api";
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
  const { t, b, user, lang, toast } = useApp();
  const router = useRouter();
  const book = useLoad(() => client.book(id), [id, user?.id]);
  const [ledger, setLedger] = useState<RecipeLedger | null>(null);
  const [busy, setBusy] = useState(false);
  const [look, setLook] = useState<ReviewInfo | null>(null);
  const [writing, setWriting] = useState(false);
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(false);
  const edit = (active: boolean) => { editingRef.current = active; setEditing(active); };
  const [saveError, setSaveError] = useState("");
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
    if ((!running && !writing) || editing) return;
    const timer = setInterval(
      async () => {
        const fresh = await client.book(id).catch(() => null);
        if (!fresh || editingRef.current) return;
        if (writing && !fresh.finishing) {
          setWriting(false);
          setLedger((current) => !current || fresh.ledger.version > current.version ? fresh.ledger : current);
        }
        if (running && fresh.review?.status !== "running") {
          setLook(fresh.review ?? null);
          setLedger((current) => !current || fresh.ledger.version > current.version ? fresh.ledger : current);
        }
      },
      writing ? 3000 : 8000,
    );
    return () => clearInterval(timer);
  }, [running, writing, id, editing]);

  useEffect(() => {
    if (book.data && book.data.access !== "owner") router.replace(`/book/${id}`);
  }, [book.data, id, router]);

  if (book.loading || !ledger)
    return book.error || (!book.loading && !book.data) ? (
      <div className="rv">
        <TopBar title={t("Review", "जाँचें")} back="/record" />
        <h1 className="display h2">{book.error ? t("Could not load this recipe.", "यह रेसिपी लोड नहीं हो सकी।") : t("This recipe could not be found.", "यह रेसिपी नहीं मिली।")}</h1>
        {book.error && <button className="btn secondary" onClick={book.reload}>{t("Try again", "फिर कोशिश करें")}</button>}
        <Link href="/record" className="btn primary">{t("Record a recipe", "रेसिपी रिकॉर्ड करें")}</Link>
      </div>
    ) : (
      <div className="content" role="status" aria-label={t("Loading", "लोड हो रहा है")}>
        <div className="skeleton" style={{ height: 320 }} />
      </div>
    );

  const recordedLive = !!book.data?.remote;
  const missing = ledger.ingredients.filter((i) => i.quantity.provenance === "missing");
  const stillOpen = missing.length + ledger.openQuestions.filter(
    (q) => (q.status === "open" || q.status === "asked") && !q.fromBuyers && !missing.some((m) => m.id === q.refId),
  ).length;
  const openQs = ledger.openQuestions.filter(
    (q) => (q.status === "open" || q.status === "asked") && !q.check && !q.fromBuyers && !missing.some((m) => m.id === q.refId),
  );

  /**
   * Save one edit. Svaad may have changed the recipe in the background meanwhile
   * (the after-call write-up, kitchen sense, the review), which makes the server
   * reject this copy as stale: then the edit is applied again to the latest
   * version and saved, so the cook's answer is never lost and nothing of Svaad's
   * is overwritten.
   */
  const persist = async (edit: (l: RecipeLedger) => RecipeLedger): Promise<boolean> => {
    setLedger(edit(structuredClone(ledger)));
    let base = ledger;
    for (let attempt = 0; ; attempt++) {
      try {
        const saved: Book = await client.saveLedger(id, edit(structuredClone(base)));
        setLedger(saved.ledger);
        return true;
      } catch (e) {
        const fresh = e instanceof ApiError && e.status === 409 && attempt < 2 ? await client.book(id).catch(() => null) : null;
        if (fresh) {
          base = fresh.ledger;
          continue;
        }
        book.reload();
        toast(t("Could not save that. Please try again.", "यह सहेजा नहीं जा सका। कृपया फिर कोशिश करें।"), "error");
        return false;
      }
    }
  };

  const fill = async (ingredientId: string, text: string) => {
    const at = new Date().toISOString();
    await persist((next) => {
      const i = next.ingredients.find((x) => x.id === ingredientId);
      if (!i) return next;
      // Her words, marked as said. No number is guessed from them.
      i.quantity = { ...i.quantity, text, provenance: "said", evidence: { sessionId: null, t: null, words: text, frameKey: null, via: "cook", at } };
      for (const q of next.openQuestions) if (q.refId === ingredientId && !q.fromBuyers) q.status = "answered";
      return next;
    });
  };

  const dismiss = async (questionId: string) => {
    await persist((next) => {
      const q = next.openQuestions.find((x) => x.id === questionId);
      if (q) q.status = "dismissed";
      return next;
    });
  };

  const answerQuestion = async (questionId: string, text: string) => {
    await persist((next) => {
      const q = next.openQuestions.find((item) => item.id === questionId);
      if (!q) return next;
      q.status = "answered";
      const words = `${b(q.question)} ${text}`;
      const tip = {
        id: `answer-${questionId}`,
        text: { en: lang === "en" ? words : "", hi: lang === "hi" ? words : "" },
        stepId: q.about === "step" ? q.refId : null,
      };
      const existing = next.tips.findIndex((item) => item.id === tip.id);
      if (existing === -1) next.tips.push(tip);
      else next.tips[existing] = tip;
      return next;
    });
  };

  /** A kitchen-sense doubt settled by the cook: "that's right" or skipped. The amount itself is never changed here. */
  const settle = async (d: SenseDoubt, status: "answered" | "dismissed") => {
    await persist((next) => {
      const q = next.openQuestions.find((x) => x.id === d.id);
      if (q) q.status = status;
      else next.openQuestions.push({ ...d.question, status });
      return next;
    });
  };

  const makeBook = async () => {
    if (
      !recordedLive && (missing.length > 0 || openQs.length > 0) &&
      !window.confirm(
        t(
          "Some amounts or questions are still unanswered. Make the book anyway? Missing amounts will stay marked as missing.",
          "कुछ मात्राएँ या सवाल अभी बाकी हैं। फिर भी किताब बनाएँ? बाकी मात्राएँ ऐसे ही दिखेंगी।",
        ),
      )
    )
      return;
    setBusy(true);
    setSaveError("");
    try {
      if (ledger.status !== "complete" && !(await persist((next) => ({ ...next, status: "complete" })))) {
        setSaveError(t("Could not save your recipe. Please try again.", "आपकी रेसिपी सहेजी नहीं जा सकी। फिर कोशिश करें।"));
        setBusy(false);
        return;
      }
      router.push(`/book/${id}`);
    } catch {
      setSaveError(t("Could not save your recipe. Please try again.", "आपकी रेसिपी सहेजी नहीं जा सकी। फिर कोशिश करें।"));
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
          {recordedLive && stillOpen
            ? t(
                `${stillOpen} detail${stillOpen > 1 ? "s are" : " is"} still open. Continue recording and Svaad will ask you aloud, or make the book as it is.`,
                `${stillOpen} बात${stillOpen > 1 ? "ें" : ""} अभी बाकी ${stillOpen > 1 ? "हैं" : "है"}। रिकॉर्डिंग जारी रखें तो Svaad बोलकर पूछ लेगा, या किताब ऐसे ही बना लें।`,
              )
            : missing.length || openQs.length
            ? t(
                "Everything below is in your words. Answer what is missing by voice, then make the book.",
                "नीचे सब आपके शब्दों में है। जो बाकी है, बोलकर बताइए, फिर किताब बनाइए।",
              )
            : t("Check the ingredients and steps before you make your book.", "किताब बनाने से पहले सामग्री और चरण जाँच लें।")}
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
          {book.data?.access === "owner" && (
            <CookFeedback id={id} sample={!!book.data.sample} ledger={ledger} reload={book.reload} />
          )}
          <Link href={`/understood/${id}`} className="rv-trace">
            <Sparkles aria-hidden />
            {t("How Svaad understood it: every moment, every check", "Svaad ने कैसे समझा: हर पल, हर जाँच")}
          </Link>
          {!recordedLive && (missing.length > 0 || openQs.length > 0) && (
            <section className="rv-missing" aria-label={t("Still missing", "अभी बाकी")}>
              <h2 className="display">{t("Still missing", "अभी बाकी")}</h2>
              <p>{t("Tap the microphone and say the amount the way you would.", "माइक दबाइए और जैसे आप बताती हैं, वैसे मात्रा बोलिए।")}</p>
              {missing.map((i) => (
                <VoiceFill key={i.id} label={b(i.name)} hint={i.quantity.text ? `“${i.quantity.text}”` : undefined} onEditing={edit} onText={(text) => fill(i.id, text)} />
              ))}
              {openQs.map((q) => (
                <div key={q.id}>
                  <VoiceFill label={b(q.question)} hint={t("Answer in your own words", "अपने शब्दों में जवाब दें")} onEditing={edit} onText={(text) => answerQuestion(q.id, text)} />
                  <button className="btn quiet" onClick={() => { void dismiss(q.id).catch(() => setSaveError(t("Could not save. Please try again.", "सहेजा नहीं जा सका। फिर कोशिश करें।"))); }}>
                    {t("Skip", "छोड़ें")}
                  </button>
                </div>
              ))}
            </section>
          )}
          {!recordedLive && <KitchenSense ledger={ledger} onSettle={async (doubt, status) => {
            try {
              await settle(doubt, status);
            } catch {
              setSaveError(t("Could not save this check. Please try again.", "यह जाँच सहेजी नहीं जा सकी। फिर कोशिश करें।"));
            }
          }} />}
          <section className="card rv-card">
            <Khata ledger={ledger} compact saved={recordedLive} />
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

      {saveError && <p role="alert">{saveError}</p>}
      {editing && <p role="status">{t("Save or cancel your answer before making the book.", "किताब बनाने से पहले जवाब सहेजें या रद्द करें।")}</p>}
      <div className="rv-actions">
        <button className="btn primary big" onClick={makeBook} disabled={busy || editing}>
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

function CookFeedback({ id, sample, ledger, reload }: { id: string; sample: boolean; ledger: RecipeLedger; reload: () => void }) {
  const { t, b, toast, user } = useApp();
  const { data, error, reload: retry } = useLoad(() => client.feedbackDigest(id), [id, user?.id, ledger.version]);
  const [saving, setSaving] = useState(false);
  const [amountFor, setAmountFor] = useState<string | null>(null);
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    if (data?.total && window.location.hash === "#feedback") section.current?.scrollIntoView({ block: "start" });
  }, [data?.total]);

  if (error) return <button className="btn secondary" onClick={retry}>{t("Retry loading feedback", "राय फिर से लोड करें")}</button>;
  if (!data?.total) return null;

  const respond = async (theme: FeedbackTheme, answer?: string) => {
    if (saving) return;
    setSaving(true);
    try {
      await client.respondToFeedback(id, theme.id, answer
        ? { status: "answered", answer, quantity: amountFor === theme.id }
        : { status: "dismissed" });
      toast(answer ? t("Added your answer to the recipe.", "जवाब रेसिपी में जोड़ दिया।") : t("Question skipped.", "सवाल छोड़ दिया।"), "ok");
      reload();
    } catch (error) {
      if (answer) throw error;
      toast(t("Couldn’t save this answer. Try again.", "जवाब नहीं सहेज पाए। फिर कोशिश करें।"), "error");
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="card rv-card rv-feedback" id="feedback" ref={section}>
      <h2 className="display h3">{t("From people who cooked it", "जिन्होंने बनाया, उनकी राय")}</h2>
      {sample && <p className="muted">{t("Sample recipe with fictional questions and feedback from this browser.", "नमूना रेसिपी में काल्पनिक सवाल और इस ब्राउज़र में दी गई राय हैं।")}</p>}
      {data.reports > 0 && <p>{t(`${data.reports} cooking report${data.reports === 1 ? "" : "s"}`, `${data.reports} बार राय मिली`)}</p>}
      {!!data.tags.length && <ul>{data.tags.map(({ tag, count }) => <li key={tag}>{t(...feedbackLabels[tag])} · {count}</li>)}</ul>}
      {data.notes.map((note, i) => <p key={i}>“{note}”</p>)}
      {data.themes.filter((theme) => theme.status === "open").map((theme) => {
        const ingredient = theme.about === "ingredient" && ledger.ingredients.find((item) => item.id === theme.refId);
        const canFill = ingredient && ["missing", "estimated"].includes(ingredient.quantity.provenance);
        return (
          <fieldset key={theme.id} disabled={saving}>
            <legend>{t(`${theme.count} question${theme.count === 1 ? "" : "s"}`, `${theme.count} सवाल`)}</legend>
            {theme.examples.map((quote) => <p key={quote} className="muted">“{quote}”</p>)}
            {canFill && ingredient && (
              <label>
                <input type="checkbox" checked={amountFor === theme.id} onChange={(e) => setAmountFor(e.target.checked ? theme.id : null)} />
                {t(`Use my reply as the amount of ${b(ingredient.name)}`, `मेरे जवाब को ${b(ingredient.name)} की मात्रा मानें`)}
              </label>
            )}
            <VoiceFill question label={b(theme.question)} hint={t("Tap the mic to answer", "जवाब देने के लिए माइक दबाएँ")} onText={(text) => respond(theme, text)} />
            <button className="btn quiet" onClick={() => respond(theme)}>{t("Skip question", "सवाल छोड़ें")}</button>
          </fieldset>
        );
      })}
    </section>
  );
}

function VoiceFill({ label, hint, onText, question, onEditing = () => {} }: { label: string; hint?: string; onText: (text: string) => Promise<void>; question?: boolean; onEditing?: (editing: boolean) => void }) {
  const { t, lang } = useApp();
  const [on, setOn] = useState(false);
  const [heard, setHeard] = useState("");
  const [typing, setTyping] = useState(false);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const save = async (text: string) => {
    if (saving) return;
    setValue(text);
    setTyping(true);
    onEditing(true);
    setSaving(true);
    setError("");
    try {
      await onText(text);
      setValue("");
      onEditing(false);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 409
        ? t("The recipe changed while you were editing. Your answer is kept; save it again.", "आपके लिखते समय रेसिपी बदल गई। आपका जवाब रखा है; दोबारा सहेजें।")
        : t("Could not save your answer. Please try again.", "जवाब सहेजा नहीं जा सका। फिर कोशिश करें।"));
    } finally { setSaving(false); }
  };

  const start = () => {
    onEditing(true);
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
          void save(text.trim());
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
          className="rv-answer-form"
          onSubmit={(e) => {
            e.preventDefault();
            const v = value.trim();
            if (v) void save(v);
          }}
        >
          <input name="q" maxLength={question ? FEEDBACK_TEXT_MAX : undefined} className="input" value={value} onFocus={() => onEditing(true)} onChange={(e) => setValue(e.target.value)} aria-label={t(`Answer for ${label}`, `${label} का जवाब`)} />
          <button className="btn primary" disabled={saving}>{saving ? t("Saving…", "सहेज रहे हैं…") : t("Save", "सहेजें")}</button>
          <button type="button" className="btn quiet" disabled={saving} onClick={() => { setValue(""); setError(""); setTyping(false); onEditing(false); }}>{t("Cancel", "रद्द करें")}</button>
        </form>
      ) : (
        <button
          className={"rv-mic" + (on ? " on" : "")}
          onClick={() => {
            if (on) {
              stop.current?.();
              setOn(false);
              onEditing(false);
            } else start();
          }}
          aria-label={on ? t("Stop listening", "सुनना बंद करें") : question ? t(`Answer: ${label}`, `जवाब दें: ${label}`) : t(`Say the amount of ${label}`, `${label} की मात्रा बोलिए`)}
        >
          {on ? <Square /> : <Mic />}
        </button>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
