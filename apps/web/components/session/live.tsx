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
import { Camera, CameraOff, ChevronUp, Clock, Hand, Keyboard, Mic, MicOff, RotateCcw, Send, SwitchCamera, Timer, X } from "lucide-react";
import type { RecipeLedger } from "@svaad/contracts";
import { client } from "@/lib/api";
import { useApp, useLoad } from "@/lib/app";
import { serviceSessions } from "@/lib/session/link";
import { firstFrame, grabJpeg, openCamera } from "@/lib/session/media";
import { startWatching } from "@/lib/session/watch";
import type { Book } from "@/lib/model";
import { Khata, Presence } from "./khata";
import { shutter, useLive, type CameraAsk as Ask, type Line, type LiveTimer } from "./use-live";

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
  // The start screen's choice is only where the camera begins: it can be turned on, off or flipped any time.
  const [camWanted, setCamWanted] = useState(cam);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [sheet, setSheet] = useState(false);
  const [history, setHistory] = useState(false);
  const [typing, setTyping] = useState(false);
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [fly, setFly] = useState<string | null>(null);
  // Bumped to reopen the watching camera after the phone cut it off.
  const [camEpoch, setCamEpoch] = useState(0);

  const onEnded = useCallback(
    (recipeId: string, ledger: RecipeLedger) => {
      void (async () => {
        stopCam.current?.();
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

  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);

  useEffect(() => () => stopCam.current?.(), []);

  const opening = useRef<Promise<boolean> | null>(null);
  const stopCamera = useCallback(() => {
    stopCam.current?.();
    stopCam.current = null;
    setCamOn(false);
  }, []);

  /** Open the camera; on failure say why (blocked permission, no camera) and leave it off. */
  const startCamera = useCallback(async (): Promise<boolean> => {
    if (!video.current || stopCam.current) return !!stopCam.current;
    // One open at a time: "Show Svaad" and the watcher can ask together.
    if (opening.current) return opening.current.catch(() => false);
    const el = video.current;
    opening.current = openCamera(el, facing).then(
      (stop) => {
        stopCam.current = stop;
        setCamOn(true);
        return true;
      },
      (e) => {
        throw e;
      },
    );
    try {
      return await opening.current;
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      setCamWanted(false);
      toast(
        name === "NotAllowedError" || name === "SecurityError"
          ? t(
              "Camera permission is blocked. Allow the camera for this site in the browser settings, then tap the camera button.",
              "कैमरे की अनुमति बंद है। ब्राउज़र सेटिंग में इस साइट के लिए कैमरा चालू कीजिए, फिर कैमरा बटन दबाइए।",
            )
          : name === "NotFoundError" || name === "OverconstrainedError"
            ? t("No camera found on this device.", "इस फ़ोन में कैमरा नहीं मिला।")
            : t("The camera could not start. Keep cooking; you can try again.", "कैमरा शुरू नहीं हुआ। आप पकाते रहिए, फिर से कोशिश कर सकते हैं।"),
        "error",
      );
      return false;
    } finally {
      opening.current = null;
    }
  }, [facing, t, toast]);

  // While the camera is on, it watches by itself: a frame goes to Svaad only when the scene changes.
  const live = s.phase === "live" && camWanted && !s.demo;
  const { watchFrame, cameraState } = s;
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
      stopCamera();
    };
  }, [live, camEpoch, startCamera, stopCamera, watchFrame]);

  // The phone's own camera app (or leaving the page) can cut off the mic and the
  // watching camera on iOS. Coming back, reopen whatever stopped.
  const { reviveMic } = s;
  const revive = useCallback(() => {
    void reviveMic();
    const stream = video.current?.srcObject as MediaStream | null;
    if (stream && stream.getVideoTracks().some((t) => t.readyState === "ended")) setCamEpoch((n) => n + 1);
  }, [reviveMic]);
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

  // Svaad knows whether it can look, so it never claims the camera is unavailable when it is on.
  const connected = s.phase === "live" && !s.demo;
  useEffect(() => {
    if (connected) cameraState(camWanted);
  }, [connected, camWanted, cameraState]);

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

  /** The cook sent the picture they took or chose (or declined with null). */
  const answer = (jpeg: string | null) => {
    if (jpeg) {
      shutter();
      setFly("data:image/jpeg;base64," + jpeg);
      setTimeout(() => setFly(null), 1100);
    }
    s.answerCamera(jpeg);
    revive();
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
            {!s.demo && s.phase !== "gate" && (
              <>
                {camOn && (
                  <button
                    className="live-icon"
                    onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))}
                    aria-label={t("Flip camera", "कैमरा पलटें")}
                  >
                    <SwitchCamera />
                  </button>
                )}
                <button
                  className={"live-icon" + (camWanted ? "" : " off")}
                  onClick={() => setCamWanted((w) => !w)}
                  aria-pressed={camWanted}
                  aria-label={camWanted ? t("Turn camera off", "कैमरा बंद करें") : t("Turn camera on", "कैमरा चालू करें")}
                >
                  {camWanted ? <Camera /> : <CameraOff />}
                </button>
              </>
            )}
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

      {s.ask && (
        <CameraAsk
          key={s.ask.requestId}
          ask={s.ask}
          gloss={s.lines.findLast((l) => l.who === "svaad")?.gloss}
          demo={s.demo}
          watching={() => {
            // The camera that is already watching, if any: the viewfinder shares it (a phone gives a page one camera at a time).
            const stream = camOn ? (video.current?.srcObject as MediaStream | null) : null;
            return stream && stream.getVideoTracks().some((x) => x.readyState === "live") ? stream : null;
          }}
          onAnswer={answer}
        />
      )}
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

/** A step on Svaad's clock: how long since the cook did it, and the sign it is waiting for. */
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
 * Svaad asks to see something or for a step photo. The card opens the camera
 * live in a viewfinder; the cook frames it, takes the picture, checks it and
 * sends it. Nothing is taken without them. A camera opened just for this
 * closes again with the card; a camera that was already watching keeps going.
 */
function CameraAsk({
  ask,
  gloss,
  demo,
  watching,
  onAnswer,
}: {
  ask: Ask;
  gloss?: string;
  demo: boolean;
  watching: () => MediaStream | null;
  onAnswer: (jpeg: string | null) => void;
}) {
  const { t } = useApp();
  const view = useRef<HTMLVideoElement>(null);
  const own = useRef<MediaStream | null>(null);
  const [state, setState] = useState<"opening" | "ready" | "blocked" | "failed">("opening");
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [shared, setShared] = useState(false);
  const [shot, setShot] = useState<string | null>(null);

  const closeOwn = useCallback(() => {
    own.current?.getTracks().forEach((x) => x.stop());
    own.current = null;
  }, []);

  const open = useCallback(
    async (face: "environment" | "user") => {
      const v = view.current;
      if (!v) return;
      setState("opening");
      try {
        let stream = own.current ? null : watching();
        setShared(!!stream);
        if (!stream) {
          closeOwn();
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: face }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
          own.current = stream;
        }
        v.srcObject = stream;
        v.muted = true;
        v.playsInline = true;
        void v.play().catch(() => undefined);
        // Ready only once a real frame is showing, so a picture is never black.
        await firstFrame(v, 8000);
        setState("ready");
      } catch (e) {
        const name = e instanceof DOMException ? e.name : "";
        setState(name === "NotAllowedError" || name === "SecurityError" ? "blocked" : "failed");
      }
    },
    [closeOwn, watching],
  );

  useEffect(() => {
    if (demo) return;
    // Opened from a timer, not the effect body: opening updates state.
    const go = setTimeout(() => void open("environment"), 0);
    return () => {
      clearTimeout(go);
      closeOwn();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const snap = () => {
    const v = view.current;
    if (!v || state !== "ready" || !v.videoWidth) return;
    shutter();
    setShot(grabJpeg(v));
  };
  const flip = () => {
    const next = facing === "environment" ? "user" : "environment";
    setFacing(next);
    closeOwn();
    void open(next);
  };
  const sample = async () => setShot(await standIn());

  return (
    <div className="ask" role="dialog" aria-modal="true" aria-labelledby="ask-prompt">
      <div className="ask-view">
        {!demo && (
          <div className={"ask-finder" + (facing === "user" ? " mirror" : "")}>
            <video ref={view} playsInline muted autoPlay aria-label={t("Camera", "कैमरा")} />
            {state === "opening" && <p className="ask-note">{t("Opening the camera…", "कैमरा खुल रहा है…")}</p>}
            {state === "blocked" && (
              <p className="ask-note">
                {t(
                  "The camera is blocked for this site. Allow it in the browser settings (on iPhone: Settings › Safari › Camera), then try again.",
                  "इस साइट के लिए कैमरा बंद है। ब्राउज़र सेटिंग में कैमरा चालू कीजिए (iPhone पर: Settings › Safari › Camera), फिर दोबारा कोशिश कीजिए।",
                )}
              </p>
            )}
            {state === "failed" && <p className="ask-note">{t("The camera did not start.", "कैमरा शुरू नहीं हुआ।")}</p>}
            {state === "ready" && !shared && !shot && (
              <button className="live-icon ask-flip" onClick={flip} aria-label={t("Flip camera", "कैमरा पलटें")}>
                <SwitchCamera />
              </button>
            )}
          </div>
        )}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {shot && <img src={"data:image/jpeg;base64," + shot} alt={t("Your photo", "आपकी फ़ोटो")} className="ask-shot" />}
      </div>
      <div className="ask-card">
        <p className="ask-reason">
          <Camera aria-hidden size={16} />
          {ask.kind === "photo" ? t("Svaad would like a photo", "Svaad एक फ़ोटो चाहता है") : t("Svaad would like to see", "Svaad देखना चाहता है")}
          <span className="sr-only">: {ask.reason}</span>
        </p>
        {ask.prompt && (
          <h2 id="ask-prompt" className="display ask-prompt" lang={/[ऀ-ॿ]/.test(ask.prompt) ? "hi" : "en"}>
            {ask.prompt}
          </h2>
        )}
        {gloss && !shot && <p className="ask-gloss">{gloss}</p>}
        <div className="ask-actions">
          {shot ? (
            <>
              <button className="btn primary big" onClick={() => onAnswer(shot)}>
                <Send aria-hidden />
                {t("Send to Svaad", "Svaad को भेजिए")}
              </button>
              <button className="btn secondary" onClick={() => (demo ? sample() : setShot(null))}>
                <RotateCcw aria-hidden />
                {t("Take again", "फिर से लीजिए")}
              </button>
            </>
          ) : demo ? (
            <button className="btn primary big" onClick={sample}>
              <Camera aria-hidden />
              {t("Show a sample photo", "नमूना फ़ोटो दिखाएँ")}
            </button>
          ) : state === "blocked" || state === "failed" ? (
            <button className="btn primary big" onClick={() => void open(facing)}>
              <RotateCcw aria-hidden />
              {t("Try the camera again", "कैमरा फिर से खोलिए")}
            </button>
          ) : (
            <button className="btn primary big" onClick={snap} disabled={state !== "ready"}>
              <Camera aria-hidden />
              {state === "ready" ? t("Take the photo", "फ़ोटो लीजिए") : t("Opening the camera…", "कैमरा खुल रहा है…")}
            </button>
          )}
          <button className="btn quiet ask-skip" onClick={() => onAnswer(null)}>
            {t("Not now", "अभी नहीं")}
          </button>
        </div>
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
