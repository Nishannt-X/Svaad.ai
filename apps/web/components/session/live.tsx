"use client";
/**
 * The live kitchen session. Full-bleed and phone-first: the stove on top,
 * Svaad's presence and the conversation in the middle, the recipe notebook
 * filling in below (beside on desktop). Nothing to type.
 */
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Brain, Camera, Check, ChevronUp, Clock, Hand, Hourglass, Keyboard, Link2, Mic, MicOff, RotateCcw, Scale, ShieldCheck, Sparkles, SwitchCamera, Timer, X } from "lucide-react";
import type { RecipeLedger } from "@svaad/contracts";
import { client } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import { serviceSessions } from "@/lib/session/link";
import { firstFrame, recordClip, type Clip } from "@/lib/session/media";
import type { Book } from "@/lib/model";
import { useModal } from "@/lib/use-modal";
import { Khata, Presence } from "./khata";
import { shutter, useLive, type CameraAsk as Ask, type Line, type LiveNote, type LiveTimer } from "./use-live";

type Lang = "hi" | "hinglish" | "en";

export function LiveSession({ id }: { id: string }) {
  const { user } = useApp();
  const [query, setQuery] = useState<{ lang: Lang; cam: boolean } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const lang = (q.get("lang") as Lang) || "hinglish";
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQuery({ lang: ["hi", "hinglish", "en"].includes(lang) ? lang : "hinglish", cam: q.get("cam") !== "0" });
  }, []);
  const base = useLoad(async () => (id === "new" ? null : client.book(id)), [id]);
  if (!query || base.loading) return <div className="live on-dark" role="status" aria-busy="true">Loading your session…</div>;
  if (base.error || (id !== "new" && !base.data)) return (
    <section className="content" role="alert">
      <h1 className="display h2">We couldn’t open this draft</h1>
      <p>Try again, or return to your recipes. Your draft has not been changed.</p>
      <button className="btn primary" onClick={base.reload}>Try again</button>{" "}
      <Link className="btn secondary" href="/record">Back to recording</Link>
    </section>
  );
  return <Live id={id} lang={query.lang} cam={query.cam} base={base.data || null} userKey={user?.id || "guest"} />;
}

function Live({ id, lang, cam, base }: { id: string; lang: Lang; cam: boolean; base: Book | null; userKey: string }) {
  const { t, b, user, toast } = useApp();
  const router = useRouter();
  // No camera runs during the call. The start screen's choice says whether Svaad may open it for a short clip.
  const camAllowed = cam;
  const [sheet, setSheet] = useState(false);
  const [history, setHistory] = useState(false);
  const [typing, setTyping] = useState(false);
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [fly, setFly] = useState<string | null>(null);

  const onEnded = useCallback(
    (recipeId: string, ledger: RecipeLedger) => {
      void (async () => {
        if (!serviceSessions || recipeId.startsWith("local-")) {
          const existing = await client.book(recipeId);
          if (existing) await client.saveLedger(recipeId, ledger).catch(() => undefined);
        }
        // The write-up finishes in the background; the cook is not kept waiting.
        toast(t("Your recipe will be ready in a few seconds. You will find it in Drafts.", "आपकी रेसिपी कुछ ही सेकंड में तैयार हो जाएगी। वह ड्राफ़्ट में मिलेगी।"), "ok");
        router.push("/shelf?tab=drafts");
      })();
    },
    [router, t, toast],
  );

  const s = useLive({ id, lang, camera: cam, user, base, onEnded });
  const historyModal = useModal(history && !s.ask, () => setHistory(false));

  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);

  // Leaving the page (or the camera taking over the audio on iOS) can cut off the mic. Coming back, reopen it.
  const { reviveMic, cameraState } = s;
  const revive = useCallback(() => void reviveMic(), [reviveMic]);
  useEffect(() => {
    const back = () => document.visibilityState === "visible" && revive();
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", revive);
    window.addEventListener("pageshow", revive);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", revive);
      window.removeEventListener("pageshow", revive);
    };
  }, [revive]);

  // Svaad knows whether the cook allowed short camera clips.
  const recording = s.phase === "live" || s.phase === "clarifying";
  const connected = recording && !s.demo;
  useEffect(() => {
    if (connected) cameraState(camAllowed);
  }, [connected, camAllowed, cameraState]);

  const begin = async () => {
    await s.begin();
  };

  // Arriving from the start screen carries the tap; begin straight away.
  useEffect(() => {
    const active = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
    if (active) void begin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (s.error) toast(s.error, "error");
  }, [s.error, toast]);

  const elapsed = Math.max(0, Math.floor((now - started) / 1000));
  // Steps on Svaad's clock: started, sign not reached yet.
  const running = s.ledger?.steps.filter((x) => x.startedAt && !x.cueAt).slice(-2) ?? [];
  const visible = s.lines.slice(-3);
  const summary = s.ledger
    ? {
        ing: s.ledger.ingredients.length,
        steps: s.ledger.steps.length,
        missing: s.ledger.ingredients.filter((i) => i.quantity.provenance === "missing").length,
        photos: s.ledger.steps.reduce((a, x) => a + x.photos.length, 0),
      }
    : null;

  /** The clip is done (picture + clip), or the cook said not now (null). */
  const answer = (shot: { jpeg: string; clip: Clip | null } | null) => {
    if (shot) {
      setFly("data:image/jpeg;base64," + shot.jpeg);
      setTimeout(() => setFly(null), 1100);
    }
    s.answerCamera(shot?.jpeg ?? null, shot?.clip ?? null);
    revive();
  };

  return (
    <div className="live on-dark">
      <div className="live-stage">
        <div className="live-scene">
          <Image src="/art/kitchen.webp" alt="" fill priority sizes="(max-width: 900px) 100vw, 60vw" className="live-art" />
          <div className="live-scene-fade" />
          <header className="live-top">
            <button className="live-icon" onClick={() => (recording ? s.finishNow() : router.push("/record"))} aria-label={t("Leave session", "सत्र छोड़ें")}>
              <X />
            </button>
            <span className="live-chip num" aria-label={t("Time cooking", "समय")}>
              <span className={"live-rec" + (recording && !s.muted ? " on" : "")} aria-hidden />
              {String(Math.floor(elapsed / 60)).padStart(2, "0")}:{String(elapsed % 60).padStart(2, "0")}
            </span>
            {s.demo && <span className="live-chip quiet">{t("Demo replay", "डेमो")}</span>}
            <span className="live-spacer" />
            {s.lastMs && <span className="live-chip quiet num" title={t("Last reply time", "पिछला जवाब")}>{(s.lastMs / 1000).toFixed(1)} s</span>}
          </header>
          {(s.timers.length > 0 || running.length > 0) && (
            <div className="live-timers">
              {running.map((st) => (
                <StepClock key={st.id} step={st} now={now} />
              ))}
              {s.timers.map((tm) => (
                <TimerChip key={tm.id} timer={tm} now={now} onDismiss={() => s.dismissTimer(tm.id)} />
              ))}
            </div>
          )}
          <Thinking notes={s.notes} now={now} />
          <div className="live-presence">
            <Presence state={s.agent} level={s.level} />
          </div>
          <PhotoStrip ledger={s.ledger} />
        </div>

        <section className="live-captions" aria-label={t("Conversation", "बातचीत")} aria-live="polite">
          {s.error && <p role="alert">{s.error}</p>}
          {visible.length === 0 && (
            <p className="live-hint">
              {s.phase === "error" ? t("The connection closed. Try again or return to your recipes.", "कनेक्शन बंद हो गया। फिर कोशिश करें।") : s.phase === "gate"
                ? t("Svaad will greet you and ask what you are making.", "Svaad नमस्ते करेगा और पूछेगा कि आप क्या बना रही हैं।")
                : t("Connecting to the kitchen", "रसोई से जुड़ रहे हैं")}
            </p>
          )}
          {visible.map((l, i) => (
            <Caption key={l.id} line={l} fade={i < visible.length - 2} />
          ))}
          {s.lines.length > 3 && (
            <button className="live-history-btn" onClick={() => setHistory(true)}>
              {t("Whole conversation", "पूरी बातचीत")}
            </button>
          )}
        </section>

        <footer className="live-controls">
          {s.phase === "gate" || s.phase === "error" ? (
            <button className="btn primary big live-begin" onClick={begin}>
              <Mic aria-hidden />
              {s.phase === "error" ? t("Try again", "फिर से शुरू करें") : t("Begin", "शुरू करें")}
            </button>
          ) : s.agent === "speaking" ? (
            <button className="live-stop" onClick={s.interrupt}>
              <Hand aria-hidden />
              {t("Svaad, wait", "Svaad, रुको")}
            </button>
          ) : (
            <>
              {(!s.demo || base) && <button
                className={"live-round" + (s.muted ? " off" : "")}
                onClick={() => s.setMuted(!s.muted)}
                aria-pressed={s.muted}
                aria-label={s.muted ? t("Resume listening", "फिर से सुनो") : t("Pause listening", "सुनना रोकें")}
              >
                {s.muted ? <MicOff /> : <Mic />}
              </button>}
              {s.textMode && (!s.demo || base) && (
                <button className="live-round" onClick={() => {
                  s.activity();
                  setTyping(true);
                }} aria-label={t("Type instead", "टाइप करें")}>
                  <Keyboard />
                </button>
              )}
              {s.phase !== "clarifying" && (
                <button className="btn primary big live-finish" onClick={s.finish} disabled={s.phase !== "live"}>
                  {s.phase === "ending" ? t("Writing it up", "लिख रहे हैं") : t("Finish", "पूरा हुआ")}
                </button>
              )}
            </>
          )}
          {s.phase === "clarifying" && (
            <button className="btn primary big live-finish" onClick={s.finishNow}>
              {t("Finish now", "अभी पूरा करें")}
            </button>
          )}
        </footer>
      </div>

      <aside className={"live-sheet" + (sheet ? " open" : "")} aria-label={t("Recipe notebook", "रेसिपी की कॉपी")}>
        <button className="live-sheet-bar" onClick={() => setSheet(!sheet)} aria-expanded={sheet}>
          <span className="live-sheet-grip" aria-hidden />
          <span className="live-sheet-title">
            <b>{b(s.ledger?.dish.name) || t("Recipe notebook", "रेसिपी की कॉपी")}</b>
            {summary && (
              <small className="num">
                {t(`${summary.ing} ingredients · ${summary.steps} steps`, `${summary.ing} सामग्री · ${summary.steps} चरण`)}
                {summary.missing > 0 && <span className="live-missing"> · {t(`${summary.missing} missing`, `${summary.missing} बाकी`)}</span>}
              </small>
            )}
          </span>
          <ChevronUp aria-hidden className="live-sheet-chev" />
        </button>
        <div className="live-changes" aria-live="polite">
          {s.changes.slice(-2).map((c) => (
            <span key={c.id} className="live-change">
              {c.text}
            </span>
          ))}
        </div>
        <div className="live-sheet-body">
          <Khata ledger={s.ledger} />
        </div>
      </aside>

      {s.ask && <ClipAsk key={s.ask.requestId} ask={s.ask} gloss={s.lines.findLast((l) => l.who === "svaad")?.gloss} demo={s.demo} allowed={camAllowed} onAnswer={answer} />}
      {s.flash > 0 && <div key={s.flash} className="live-flash" aria-hidden />}
      {fly && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={fly} alt="" className="live-fly" aria-hidden />
      )}

      {history && !s.ask && (
        <div ref={historyModal} tabIndex={-1} className="live-history" role="dialog" aria-modal="true" aria-label={t("Whole conversation", "पूरी बातचीत")}>
          <div className="live-history-head">
            <h2 className="display h3">{t("Whole conversation", "पूरी बातचीत")}</h2>
            <button className="live-icon" onClick={() => setHistory(false)} aria-label={t("Close", "बंद करें")}>
              <X />
            </button>
          </div>
          <div className="live-history-body">
            {s.lines.map((l) => (
              <Caption key={l.id} line={l} />
            ))}
          </div>
        </div>
      )}

      {typing && (
        <form
          className="live-type"
          onSubmit={(e) => {
            e.preventDefault();
            const v = new FormData(e.currentTarget).get("text")?.toString().trim();
            if (v) s.sendText(v);
            setTyping(false);
          }}
        >
          <input name="text" className="input" autoFocus onChange={s.activity} placeholder={t("Say it in a line", "एक लाइन में लिखिए")} aria-label={t("Your words", "आपके शब्द")} />
          <button className="btn primary">{t("Send", "भेजें")}</button>
        </form>
      )}
    </div>
  );
}

function Caption({ line, fade }: { line: Line; fade?: boolean }) {
  const { t } = useApp();
  return (
    <div className={`cap ${line.who}${line.partial ? " partial" : ""}${fade ? " fade" : ""}`}>
      <span className="cap-who">{line.who === "cook" ? t("You", "आप") : "Svaad"}</span>
      <p className="cap-text" lang={/[ऀ-ॿ]/.test(line.text) ? "hi" : "en"}>
        {line.text}
      </p>
      {line.gloss && !line.partial && <p className="cap-gloss">{line.gloss}</p>}
    </div>
  );
}

function PhotoStrip({ ledger }: { ledger: RecipeLedger | null }) {
  const { t } = useApp();
  const photos = ledger?.steps.flatMap((s) => s.photos.filter((p) => p.url).map((p) => ({ p, n: s.order }))) || [];
  if (!photos.length) return null;
  return (
    <ul className="live-strip" aria-label={t("Photos taken", "ली गई फ़ोटो")}>
      {photos.map(({ p, n }) => (
        <li key={p.id}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.url!} alt={t(`Step ${n} photo`, `चरण ${n} की फ़ोटो`)} />
          <span className="num">{n}</span>
        </li>
      ))}
    </ul>
  );
}

/** A step on Svaad's clock: how long since the cook did it, and the sign it is waiting for. */
/** Icons for Svaad's thinking notes, shared with the "How Svaad understood it" page. */
export const NOTE_ICON: Record<LiveNote["kind"], typeof Clock> = {
  asked: Brain,
  answered: Link2,
  reminder: Bell,
  quiet: Hourglass,
  clock: Clock,
  clip: Camera,
  tidy: Sparkles,
  estimate: Scale,
  filled: Check,
  check: ShieldCheck,
  memory: Brain,
};

/** Svaad's reasoning as it happens: the newest few notes, each fading after a while. */
function Thinking({ notes, now }: { notes: LiveNote[]; now: number }) {
  const { t } = useApp();
  const fresh = notes.filter((n) => now - n.at < 14000).slice(-3);
  if (!fresh.length) return null;
  return (
    <ul className="live-thinking" aria-live="polite" aria-label={t("What Svaad is noticing", "Svaad क्या समझ रहा है")}>
      {fresh.map((n) => {
        const Icon = NOTE_ICON[n.kind];
        return (
          <li key={n.id} className={"think-chip " + n.kind}>
            <Icon aria-hidden size={14} />
            <span>{t(n.text.en, n.text.hi)}</span>
          </li>
        );
      })}
    </ul>
  );
}

function StepClock({ step, now }: { step: RecipeLedger["steps"][number]; now: number }) {
  const { b, t } = useApp();
  const sec = Math.max(0, Math.floor((now - Date.parse(step.startedAt!)) / 1000));
  const cue = step.sensoryCues[0];
  return (
    <div className="live-timer clock" role="timer" aria-label={t(`Step ${step.order}, running`, `चरण ${step.order} चल रहा है`)}>
      <Clock aria-hidden className="live-clock-icon" />
      <span>
        <b>{cue ? b(cue) : b(step.action)}</b>
        <span className="num">
          {t("Step", "चरण")} {step.order} · {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, "0")}
        </span>
      </span>
    </div>
  );
}

function TimerChip({ timer, now, onDismiss }: { timer: LiveTimer; now: number; onDismiss: () => void }) {
  const { b, t } = useApp();
  const left = Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
  const frac = 1 - left / timer.seconds;
  return (
    <button className={"live-timer" + (timer.done ? " done" : "")} onClick={timer.done ? onDismiss : undefined} aria-label={b(timer.label)}>
      <svg viewBox="0 0 36 36" aria-hidden>
        <circle cx="18" cy="18" r="15" className="track" />
        <circle cx="18" cy="18" r="15" className="fill" style={{ strokeDashoffset: 94.2 * (1 - frac) }} />
      </svg>
      <Timer aria-hidden className="live-timer-icon" />
      <span>
        <b>{b(timer.label)}</b>
        <span className="num">{timer.done ? t("Done", "हो गया") : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`}</span>
      </span>
    </button>
  );
}

/**
 * Svaad asks to see something or for a step photo. The camera opens by
 * itself, gives the cook a moment to point it, records a 3–4 second clip,
 * keeps its sharpest picture and closes. The cook only points the phone and
 * can say "Not now" at any time.
 */
function ClipAsk({
  ask,
  gloss,
  demo,
  allowed,
  onAnswer,
}: {
  ask: Ask;
  gloss?: string;
  demo: boolean;
  allowed: boolean;
  onAnswer: (shot: { jpeg: string; clip: Clip | null } | null) => void;
}) {
  const { t } = useApp();
  const view = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const run = useRef(0);
  const [state, setState] = useState<"opening" | "aim" | "recording" | "done" | "blocked" | "failed">("opening");
  const [count, setCount] = useState(3);
  const [facing, setFacing] = useState<"environment" | "user">("environment");

  const close = useCallback(() => {
    stream.current?.getTracks().forEach((x) => x.stop());
    stream.current = null;
  }, []);

  const go = useCallback(
    async (face: "environment" | "user") => {
      const my = ++run.current;
      const live = () => my === run.current;
      const v = view.current;
      if (!v) return;
      close();
      setState("opening");
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: face }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        if (!live()) return s.getTracks().forEach((x) => x.stop());
        stream.current = s;
        v.srcObject = s;
        v.muted = true;
        v.playsInline = true;
        void v.play().catch(() => undefined);
        await firstFrame(v, 8000);
        // A moment to point the phone at it.
        setState("aim");
        for (let n = 3; n > 0; n--) {
          if (!live()) return;
          setCount(n);
          await sleep(800);
        }
        if (!live()) return;
        setState("recording");
        const shot = await recordClip(v, s, 3600);
        if (!live()) return;
        setState("done");
        shutter();
        close();
        onAnswer(shot);
      } catch (e) {
        if (!live()) return;
        close();
        const name = e instanceof DOMException ? e.name : "";
        setState(name === "NotAllowedError" || name === "SecurityError" ? "blocked" : "failed");
      }
    },
    [close, onAnswer],
  );

  useEffect(() => {
    if (demo) return;
    // The cook did not allow the camera: decline at once.
    if (!allowed) return onAnswer(null);
    const start = setTimeout(() => void go("environment"), 0);
    return () => {
      clearTimeout(start);
      // A counter, not a DOM node: bumping it stops a clip still in progress.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      run.current++;
      close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const flip = () => {
    const next = facing === "environment" ? "user" : "environment";
    setFacing(next);
    void go(next);
  };
  const sample = async () => {
    const jpeg = await standIn();
    if (jpeg) onAnswer({ jpeg, clip: null });
  };
  const skip = () => {
    run.current++;
    close();
    onAnswer(null);
  };
  const modal = useModal(true, skip);

  return (
    <div ref={modal} tabIndex={-1} className="cam-ask" role="dialog" aria-modal="true" aria-labelledby="ask-prompt">
      <div className="ask-view">
        {!demo && (
          <div className={"ask-finder" + (facing === "user" ? " mirror" : "")}>
            <video ref={view} playsInline muted autoPlay aria-label={t("Camera", "कैमरा")} />
            {state === "aim" && <b className="ask-count num">{count}</b>}
            {state === "recording" && (
              <span className="ask-rec">
                <span className="live-rec on" aria-hidden />
                {t("Recording", "रिकॉर्ड हो रहा है")}
              </span>
            )}
            {state === "opening" && <p className="ask-note">{t("Turning the camera on…", "कैमरा ऑन हो रहा है…")}</p>}
            {state === "blocked" && (
              <p className="ask-note">
                {t(
                  "The camera is blocked for this site. Allow it in the browser settings (on iPhone: Settings › Safari › Camera), then try again.",
                  "इस साइट के लिए कैमरा बंद है। ब्राउज़र सेटिंग में कैमरा चालू कीजिए (iPhone पर: Settings › Safari › Camera), फिर दोबारा कोशिश कीजिए।",
                )}
              </p>
            )}
            {state === "failed" && <p className="ask-note">{t("The camera did not start.", "कैमरा शुरू नहीं हुआ।")}</p>}
            {state === "aim" && (
              <button className="live-icon ask-flip" onClick={flip} aria-label={t("Flip camera", "कैमरा पलटें")}>
                <SwitchCamera />
              </button>
            )}
          </div>
        )}
      </div>
      <div className="ask-card">
        <p className="ask-reason">
          <Camera aria-hidden size={16} />
          {state === "aim"
            ? t("Point the phone at it", "फ़ोन उस तरफ़ कीजिए")
            : state === "recording"
              ? t("Hold steady for a few seconds", "कुछ सेकंड फ़ोन स्थिर रखिए")
              : ask.kind === "photo"
                ? t("A short clip for your recipe", "आपकी रेसिपी के लिए छोटी वीडियो")
                : t("Svaad would like to see", "Svaad देखना चाहता है")}
          <span className="sr-only">: {ask.reason}</span>
        </p>
        {ask.prompt && (
          <h2 id="ask-prompt" className="display ask-prompt" lang={/[ऀ-ॿ]/.test(ask.prompt) ? "hi" : "en"}>
            {ask.prompt}
          </h2>
        )}
        {gloss && <p className="ask-gloss">{gloss}</p>}
        <div className="ask-actions">
          {demo ? (
            <button className="btn primary big" onClick={sample}>
              <Camera aria-hidden />
              {t("Show a sample photo", "नमूना फ़ोटो दिखाएँ")}
            </button>
          ) : (
            (state === "blocked" || state === "failed") && (
              <button className="btn primary big" onClick={() => void go(facing)}>
                <RotateCcw aria-hidden />
                {t("Try the camera again", "कैमरा फिर से खोलिए")}
              </button>
            )
          )}
          <button className="btn quiet ask-skip" onClick={skip}>
            {t("Not now", "अभी नहीं")}
          </button>
        </div>
      </div>
    </div>
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Demo stand-in frame when the camera is off: a crop of the dal plate art. */
async function standIn(): Promise<string | null> {
  try {
    const img = new window.Image();
    img.src = "/art/dal.webp";
    await img.decode();
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 480;
    const side = Math.min(img.width, img.height * (4 / 3));
    c.getContext("2d")!.drawImage(img, (img.width - side) / 2, img.height * 0.2, side, side * 0.75, 0, 0, 640, 480);
    return c.toDataURL("image/jpeg", 0.72).split(",")[1];
  } catch {
    return null;
  }
}
