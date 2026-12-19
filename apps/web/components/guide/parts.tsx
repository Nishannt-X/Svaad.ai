"use client";
/** Pieces of the cook-along screen: timers, the camera sheet and the doubt sheet. */
import { useEffect, useRef, useState } from "react";
import { Camera, Mic, Pause, Play, Plus, Timer, X } from "lucide-react";
import { useApp } from "@/lib/app";
import { canListen, grabJpeg, openCamera } from "@/lib/session/media";
import { clock, remaining, type KitchenTimer } from "@/lib/guide/timers";
import type { Bi } from "@/lib/model";
import { useModal } from "@/lib/use-modal";

export function TimerChips({
  timers,
  now,
  onToggle,
  onRemove,
  onExtend,
  onAdd,
}: {
  timers: KitchenTimer[];
  now: number;
  onToggle: (id: string) => void;
  onRemove: (id: string) => void;
  onExtend: (id: string, sec: number) => void;
  onAdd: (sec: number) => void;
}) {
  const { t, b } = useApp();
  const [picking, setPicking] = useState(false);
  return (
    <div className="g-timers" aria-label={t("Timers", "टाइमर")}>
      <ul className="g-timer-list">
        {timers.map((tm) => {
          const left = remaining(tm, now);
          const paused = tm.endAt === null && !tm.done;
          const pct = tm.total ? 1 - left / tm.total : 1;
          return (
            <li
              key={tm.id}
              className={"g-timer" + (tm.done ? " done" : "") + (paused ? " paused" : "")}
              style={{ ["--pct" as string]: String(pct) }}
            >
              <span className="g-timer-fill" aria-hidden />
              <span className="g-timer-text">
                <span className="g-timer-label">{b(tm.label)}</span>
                <span className="g-timer-clock num" role="timer" aria-live={tm.done ? "assertive" : "off"}>
                  {tm.done ? t("Done", "हो गया") : clock(left)}
                </span>
              </span>
              {!tm.done && (
                <button
                  className="g-timer-btn"
                  onClick={() => onToggle(tm.id)}
                  aria-label={paused ? t("Resume timer", "टाइमर चालू करें") : t("Pause timer", "टाइमर रोकें")}
                >
                  {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
                </button>
              )}
              <button
                className="g-timer-btn"
                onClick={() => onExtend(tm.id, 60)}
                aria-label={t("Add one minute", "एक मिनट और")}
              >
                +1
              </button>
              <button
                className="g-timer-btn"
                onClick={() => onRemove(tm.id)}
                aria-label={t("Remove timer", "टाइमर हटाएँ")}
              >
                <X aria-hidden />
              </button>
            </li>
          );
        })}
        <li className="g-timer-add">
          {picking ? (
            <span className="g-timer-pick" role="group" aria-label={t("New timer", "नया टाइमर")}>
              {[1, 5, 10, 15].map((m) => (
                <button
                  key={m}
                  className="g-pill"
                  onClick={() => {
                    onAdd(m * 60);
                    setPicking(false);
                  }}
                >
                  {t(`${m} min`, `${m} मिनट`)}
                </button>
              ))}
              <button className="g-pill ghost" onClick={() => setPicking(false)} aria-label={t("Close", "बंद करें")}>
                <X aria-hidden />
              </button>
            </span>
          ) : (
            <button className="g-pill ghost" onClick={() => setPicking(true)}>
              <Plus aria-hidden />
              <Timer aria-hidden />
              {t("Timer", "टाइमर")}
            </button>
          )}
        </li>
      </ul>
    </div>
  );
}

/** Full-screen camera with a frame guide. Used for doubts and for service requests. */
export function CameraSheet({
  prompt,
  onCapture,
  onClose,
}: {
  prompt?: string;
  onCapture: (jpeg: string) => void;
  onClose: (failed?: boolean) => void;
}) {
  const modal = useModal(true, () => onClose());
  const { t } = useApp();
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"opening" | "ready" | "failed">("opening");
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    let stop: (() => void) | undefined;
    let live = true;
    openCamera(video.current!)
      .then((s) => {
        if (!live) return s();
        stop = s;
        setState("ready");
      })
      .catch(() => live && setState("failed"));
    return () => {
      live = false;
      stop?.();
    };
  }, []);
  const shoot = () => {
    if (!video.current) return;
    setFlash(true);
    const jpeg = grabJpeg(video.current);
    setTimeout(() => onCapture(jpeg), 220);
  };
  return (
    <div ref={modal} tabIndex={-1} className="g-camera" role="dialog" aria-modal="true" aria-label={t("Show the pan", "कड़ाही दिखाइए")}>
      <video ref={video} className="g-camera-video" playsInline muted />
      <div className="g-camera-frame" aria-hidden>
        <span />
      </div>
      {flash && <div className="g-camera-flash" aria-hidden />}
      <div className="g-camera-top">
        <p className="g-camera-prompt">
          {prompt || t("Show the pan inside the circle", "कड़ाही को गोले के अंदर दिखाइए")}
        </p>
        <button className="g-round" onClick={() => onClose()} aria-label={t("Close camera", "कैमरा बंद करें")}>
          <X aria-hidden />
        </button>
      </div>
      <div className="g-camera-bottom">
        {state === "failed" ? (
          <div className="g-camera-failed">
            <p>{t("The camera could not open. Check the permission and try again.", "कैमरा नहीं खुला। अनुमति जाँचकर फिर कोशिश करें।")}</p>
            <button className="btn secondary big" onClick={() => onClose(true)}>
              {t("Go back", "वापस जाएँ")}
            </button>
          </div>
        ) : (
          <button
            className="g-shutter"
            onClick={shoot}
            disabled={state !== "ready"}
            aria-label={t("Take photo", "फ़ोटो लें")}
          >
            <Camera aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}

/** Ask a doubt by voice; typing is the fallback, not the default. */
export function AskSheet({
  heard,
  listening,
  serverListening,
  onAsk,
  onClose,
  onCamera,
}: {
  heard: string;
  listening: boolean;
  serverListening: boolean;
  onAsk: (q: string) => void;
  onClose: () => void;
  onCamera: () => void;
}) {
  const modal = useModal(true, onClose);
  const { t } = useApp();
  const [typing, setTyping] = useState(!canListen() && !serverListening);
  const [text, setText] = useState("");
  return (
    <div className="g-sheet-wrap" onClick={onClose}>
      <div
        className="g-sheet"
        ref={modal}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t("Ask a doubt", "सवाल पूछें")}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="g-sheet-head">
          <h2 className="display">{t("Ask Svaad", "Svaad से पूछिए")}</h2>
          <button className="g-round" onClick={onClose} aria-label={t("Close", "बंद करें")}>
            <X aria-hidden />
          </button>
        </div>
        {!typing && (
          <div className="g-ask-listen">
            <span className={"g-ask-orb" + (listening || serverListening ? " on" : "")} aria-hidden>
              <Mic />
            </span>
            <p className="g-ask-heard" aria-live="polite">
              {heard || t("Listening. Ask anything about this step.", "सुन रहे हैं। इस कदम के बारे में कुछ भी पूछिए।")}
            </p>
            <p className="g-ask-examples">
              {t("“How much ghee?” · “Kab tak bhunna hai?” · “Aanch kitni?”", "“घी कितना?” · “कब तक भूनना है?” · “आँच कितनी?”")}
            </p>
          </div>
        )}
        {typing && (
          <form
            className="g-ask-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) onAsk(text.trim());
            }}
          >
            <label className="field">
              <span>{t("Your question", "आपका सवाल")}</span>
              <input
                className="input"
                value={text}
                autoFocus
                onChange={(e) => setText(e.target.value)}
                placeholder={t("How much ghee?", "घी कितना डालना है?")}
              />
            </label>
            <button className="btn primary big block" type="submit" disabled={!text.trim()}>
              {t("Ask", "पूछें")}
            </button>
          </form>
        )}
        <div className="g-ask-alt">
          <button className="btn secondary big" onClick={onCamera}>
            <Camera aria-hidden />
            {t("Show on camera", "कैमरे पर दिखाएँ")}
          </button>
          {!typing && (
            <button className="btn quiet" onClick={() => setTyping(true)}>
              {t("Type instead", "लिखकर पूछें")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function AnswerCard({ q, a, photo, pending }: { q: string; a?: Bi; photo?: string; pending?: boolean }) {
  const { t, b } = useApp();
  return (
    <article className="g-answer" aria-live="polite">
      <p className="g-answer-q">
        <span className="sr-only">{t("You asked:", "आपने पूछा:")}</span>
        {q}
      </p>
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="g-answer-photo" src={photo} alt={t("Your photo of the pan", "कड़ाही की आपकी फ़ोटो")} />
      )}
      <p className="g-answer-a">{pending ? t("Svaad is thinking…", "Svaad सोच रहा है…") : b(a)}</p>
    </article>
  );
}
