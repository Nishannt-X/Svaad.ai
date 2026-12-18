"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import type { FridgeItem } from "@svaad/contracts/fridge";
import { ApiError } from "@/lib/api";
import { useApp } from "@/lib/app";
import { scanFridge } from "@/lib/fridge";
import { firstFrame, grabJpeg, openCamera } from "@/lib/session/media";
import { Button } from "@/components/ui/button";

export function FridgeCamera({ onClose, onFound }: { onClose: () => void; onFound: (items: FridgeItem[]) => void }) {
  const { t } = useApp();
  const video = useRef<HTMLVideoElement>(null);
  const [shots, setShots] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    const node = video.current;
    if (!node || reading || blocked) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    async function start(el: HTMLVideoElement) {
      try {
        stop = await openCamera(el);
        if (cancelled) return stop();
        await firstFrame(el);
        if (!cancelled) setReady(true);
      } catch {
        stop?.();
        if (!cancelled) setBlocked(true);
      }
    }
    void start(node);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [attempt, reading, blocked]);

  async function scan() {
    const controller = new AbortController();
    pending.current = controller;
    setReady(false);
    setReading(true);
    setError("");
    try {
      const items = await scanFridge(shots, controller.signal);
      if (controller.signal.aborted) return;
      if (items.length) return onFound(items);
      setError(t("No food was clear. Try a closer shot.", "सामग्री साफ़ नहीं दिखी। पास से फ़ोटो लें।"));
      setShots([]);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof ApiError && e.status === 429
        ? t("Scan limit reached. Try again in an hour or add items below.", "स्कैन सीमा पूरी हुई। एक घंटे बाद कोशिश करें या नीचे सामग्री जोड़ें।")
        : t("Couldn’t read these photos. Try again or enter ingredients.", "फ़ोटो पढ़ नहीं पाई। फिर कोशिश करें या सामग्री जोड़ें।"));
    }
    setReading(false);
  }

  return (
    <section className="fridge-camera card">
      <div className="fridge-row">
        <strong>{t("Fridge photos", "फ़्रिज की फ़ोटो")} · {shots.length}/3</strong>
        <Button variant="quiet" onClick={onClose}><X />{t("Cancel", "रद्द करें")}</Button>
      </div>
      {reading ? <p role="status">{t("Looking for ingredients…", "सामग्री ढूँढ रही हूँ…")}</p> : (
        <>
          {blocked ? (
            <>
              <p role="alert">{t("Allow camera access in your browser, then try again.", "ब्राउज़र में कैमरे की अनुमति दें, फिर कोशिश करें।")}</p>
              <Button onClick={() => { setBlocked(false); setAttempt(n => n + 1); }}>{t("Retry camera", "कैमरा फिर खोलें")}</Button>
            </>
          ) : (
            <>
              <video muted playsInline ref={video} aria-label={t("Camera preview", "कैमरा दृश्य")} />
              <Button variant="secondary" disabled={!ready || shots.length === 3} onClick={() => {
                if (video.current?.videoWidth) setShots([...shots, grabJpeg(video.current)]);
              }}><Camera />{t("Take photo", "फ़ोटो लें")}</Button>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          {!!shots.length && (
            <>
              <div className="fridge-row">
                {shots.map((shot, i) => (
                  <button key={i} onClick={() => setShots(shots.filter((_, n) => n !== i))} aria-label={t(`Remove photo ${i + 1}`, `फ़ोटो ${i + 1} हटाएँ`)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img alt="" src={"data:image/jpeg;base64," + shot} /><X aria-hidden />
                  </button>
                ))}
              </div>
              <Button onClick={scan}>{t("Identify ingredients", "सामग्री पहचानें")}</Button>
            </>
          )}
        </>
      )}
    </section>
  );
}
