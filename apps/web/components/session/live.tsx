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
import { Camera, ChevronUp, Hand, Keyboard, Mic, MicOff, Timer, X } from "lucide-react";
import type { RecipeLedger } from "@svaad/contracts";
import { client } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import { serviceSessions } from "@/lib/session/link";
import { grabJpeg, openCamera } from "@/lib/session/media";
import { startWatching } from "@/lib/session/watch";
import type { Book } from "@/lib/model";
import { Khata, Presence } from "./khata";
import { shutter, useLive, type Line, type LiveTimer } from "./use-live";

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
  const video = useRef<HTMLVideoElement>(null);
  const stopCam = useRef<(() => void) | null>(null);
  const [camOn, setCamOn] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [history, setHistory] = useState(false);
  const [typing, setTyping] = useState(false);
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [fly, setFly] = useState<string | null>(null);

  const grab = useCallback(async (): Promise<string | null> => {
    const v = video.current;
    if (v && v.srcObject && v.videoWidth > 0) return grabJpeg(v, 640, 0.72);
    if (!serviceSessions || id.startsWith("local-")) return standIn();
    return null;
  }, [id]);

  const onEnded = useCallback(
    (recipeId: string, ledger: RecipeLedger) => {
      void (async () => {
        stopCam.current?.();
        if (!serviceSessions || recipeId.startsWith("local-")) {
          const existing = await client.book(recipeId);
          if (existing) await client.saveLedger(recipeId, ledger).catch(() => undefined);
        }
        router.push(`/review/${recipeId}`);
      })();
    },
    [router],
  );

  const s = useLive({ id, lang, camera: cam, user, base, grab, onEnded });

  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);

  useEffect(() => () => stopCam.current?.(), []);

  const startCamera = useCallback(async () => {
    if (!video.current || stopCam.current) return !!stopCam.current;
    try {
      stopCam.current = await openCamera(video.current);
      setCamOn(true);
      return true;
    } catch {
      return false;
    }
  }, []);

  // The camera watches by itself while cooking (if the cook chose the camera):
  // it opens when the session goes live and sends a frame only when the scene changes.
  const live = s.phase === "live" && cam && !s.demo;
  const { watchFrame } = s;
  useEffect(() => {
    if (!live) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    // Opened from a timer, not the effect body: opening the camera updates state.
    const open = setTimeout(() => {
      void startCamera().then((ok) => {
        if (ok && !cancelled && video.current) stop = startWatching(video.current, watchFrame);
      });
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(open);
      stop?.();
    };
  }, [live, startCamera, watchFrame]);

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
  const visible = s.lines.slice(-3);
  const summary = s.ledger
    ? {
        ing: s.ledger.ingredients.length,
        steps: s.ledger.steps.length,
        missing: s.ledger.ingredients.filter((i) => i.quantity.provenance === "missing").length,
        photos: s.ledger.steps.reduce((a, x) => a + x.photos.length, 0),
      }
    : null;

  const answer = async (show: boolean) => {
    if (!show) return s.answerCamera(null);
    if (cam && !s.demo && !(await startCamera())) {
      toast(t("Camera unavailable. You can keep cooking without it.", "कैमरा उपलब्ध नहीं है। आप बिना कैमरे के जारी रख सकती हैं।"), "error");
    }
    const jpeg = await grab();
    shutter();
    if (jpeg) {
      setFly("data:image/jpeg;base64," + jpeg);
      setTimeout(() => setFly(null), 1100);
    }
    s.answerCamera(jpeg);
  };

  return (
    <div className="live on-dark">
      <div className="live-stage">
        <div className="live-scene">
          <video ref={video} className={"live-video" + (camOn ? " on" : "")} playsInline muted aria-hidden />
          {!camOn && (
            <Image src="/art/kitchen.webp" alt="" fill priority sizes="(max-width: 900px) 100vw, 60vw" className="live-art" />
          )}
          <div className="live-scene-fade" />
          <header className="live-top">
            <button className="live-icon" onClick={() => (s.phase === "live" ? s.finish() : router.push("/record"))} aria-label={t("Leave session", "सत्र छोड़ें")}>
              <X />
            </button>
            <span className="live-chip num" aria-label={t("Time cooking", "समय")}>
              <span className={"live-rec" + (s.phase === "live" && !s.muted ? " on" : "")} aria-hidden />
              {String(Math.floor(elapsed / 60)).padStart(2, "0")}:{String(elapsed % 60).padStart(2, "0")}
            </span>
            {s.demo && <span className="live-chip quiet">{t("Demo replay", "डेमो")}</span>}
            <span className="live-spacer" />
            {s.lastMs && <span className="live-chip quiet num" title={t("Last reply time", "पिछला जवाब")}>{(s.lastMs / 1000).toFixed(1)} s</span>}
          </header>
          {s.timers.length > 0 && (
            <div className="live-timers">
              {s.timers.map((tm) => (
                <TimerChip key={tm.id} timer={tm} now={now} onDismiss={() => s.dismissTimer(tm.id)} />
              ))}
            </div>
          )}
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
                <button className="live-round" onClick={() => setTyping(true)} aria-label={t("Type instead", "टाइप करें")}>
                  <Keyboard />
                </button>
              )}
              <button className="btn primary big live-finish" onClick={s.finish} disabled={s.phase !== "live"}>
                {s.phase === "ending" ? t("Writing it up", "लिख रहे हैं") : t("Finish", "पूरा हुआ")}
              </button>
            </>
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
          {s.changes.map((c) => (
            <span key={c.id} className="live-change">
              {c.text}
            </span>
          ))}
        </div>
        <div className="live-sheet-body">
          <Khata ledger={s.ledger} />
        </div>
      </aside>

      {s.ask && <CameraAsk prompt={s.ask.prompt} gloss={s.lines.findLast((l) => l.who === "svaad")?.gloss} reason={s.ask.reason} cam={cam} demo={s.demo} onAnswer={answer} />}
      {s.flash > 0 && <div key={s.flash} className="live-flash" aria-hidden />}
      {fly && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={fly} alt="" className="live-fly" aria-hidden />
      )}

      {history && (
        <div className="live-history" role="dialog" aria-modal="true" aria-label={t("Whole conversation", "पूरी बातचीत")}>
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
          <input name="text" className="input" autoFocus placeholder={t("Say it in a line", "एक लाइन में लिखिए")} aria-label={t("Your words", "आपके शब्द")} />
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

function CameraAsk({
  prompt,
  gloss,
  reason,
  cam,
  demo,
  onAnswer,
}: {
  prompt: string;
  gloss?: string;
  reason: string;
  cam: boolean;
  demo: boolean;
  onAnswer: (show: boolean) => Promise<void> | void;
}) {
  const { t } = useApp();
  const [count, setCount] = useState<number | null>(null);
  const show = () => {
    setCount(3);
    let n = 3;
    const i = setInterval(() => {
      n--;
      if (n === 0) {
        clearInterval(i);
        void onAnswer(true);
      } else setCount(n);
    }, 700);
  };
  return (
    <div className="ask" role="dialog" aria-modal="true" aria-labelledby="ask-prompt">
      <div className="ask-frame" aria-hidden>
        <span />
        <span />
        <span />
        <span />
        {count !== null && <b className="ask-count num">{count}</b>}
      </div>
      <div className="ask-card">
        <p className="ask-reason">
          <Camera aria-hidden size={16} />
          {t("Svaad would like to look", "Svaad देखना चाहता है")}
          <span className="sr-only">: {reason}</span>
        </p>
        <h2 id="ask-prompt" className="display ask-prompt" lang={/[ऀ-ॿ]/.test(prompt) ? "hi" : "en"}>
          {prompt}
        </h2>
        {gloss && <p className="ask-gloss">{gloss}</p>}
        {count === null && (
          <div className="ask-actions">
            {(cam || demo) && <button className="btn primary big" onClick={show}>
              <Camera aria-hidden />
              {demo ? t("Show a sample photo", "नमूना फ़ोटो दिखाएँ") : t("Show Svaad", "दिखाइए")}
            </button>}
            <button className="btn quiet ask-skip" onClick={() => onAnswer(false)}>
              {cam || demo ? t("Not now", "अभी नहीं") : t("Continue with voice", "बोलकर जारी रखें")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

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
