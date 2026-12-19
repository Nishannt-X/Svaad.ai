"use client";
/**
 * Kitchen timers for the cook-along. Several can run at once and they keep
 * running when the cook moves between steps. Times are stored as end
 * timestamps so a backgrounded tab still finishes on time.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Bi } from "../model";
import { load, save } from "../api/store";

export interface KitchenTimer {
  id: string;
  label: Bi;
  total: number; // seconds
  endAt: number | null; // ms timestamp while running
  left: number; // seconds left when paused
  done: boolean;
  stepId?: string | null;
  /** Set by the realtime service; report timer.done back. */
  remote?: boolean;
}

export function remaining(t: KitchenTimer, now = Date.now()) {
  if (t.done) return 0;
  if (t.endAt === null) return t.left;
  return Math.max(0, Math.ceil((t.endAt - now) / 1000));
}

export function clock(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** A short two-tone kitchen chime, made with WebAudio. */
export function chime() {
  try {
    const ctx = new AudioContext();
    [0, 0.28, 0.56].forEach((at, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = i === 1 ? 660 : 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.25);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + at);
      o.stop(ctx.currentTime + at + 0.3);
    });
    setTimeout(() => void ctx.close(), 1200);
  } catch {
    /* no audio: the chip still highlights */
  }
}

export function useTimers(onDone: (t: KitchenTimer) => void, recipeId?: string) {
  const [timers, setTimers] = useState<KitchenTimer[]>([]);
  const [restored, setRestored] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const done = useRef(onDone);
  const list = useRef(timers);
  useEffect(() => {
    // Browser storage is unavailable during server rendering.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (recipeId) setTimers(load<KitchenTimer[]>(`guide.timers.${recipeId}`, []));
    setRestored(true);
  }, [recipeId]);
  useEffect(() => {
    if (restored && recipeId) save(`guide.timers.${recipeId}`, timers.filter((timer) => !timer.remote));
  }, [timers, recipeId, restored]);
  useEffect(() => {
    done.current = onDone;
    list.current = timers;
  }, [onDone, timers]);

  const running = timers.some((t) => !t.done && t.endAt !== null);
  useEffect(() => {
    if (!running) return;
    const tick = setInterval(() => {
      const at = Date.now();
      setNow(at);
      const due = list.current.filter((t) => !t.done && t.endAt !== null && t.endAt <= at);
      if (!due.length) return;
      const ids = new Set(due.map((t) => t.id));
      list.current = list.current.map((t) => (ids.has(t.id) ? { ...t, done: true } : t));
      setTimers((l) =>
        l.map((t) => (ids.has(t.id) ? { ...t, done: true, endAt: null, left: 0 } : t)),
      );
      due.forEach((t) => done.current({ ...t, done: true, endAt: null, left: 0 }));
    }, 250);
    return () => clearInterval(tick);
  }, [running]);

  const add = useCallback(
    (seconds: number, label: Bi, opts: { id?: string; stepId?: string | null; remote?: boolean } = {}) => {
      const id = opts.id || "t" + Math.random().toString(36).slice(2, 8);
      setTimers((list) => [
        ...list.filter((t) => t.id !== id),
        {
          id,
          label,
          total: seconds,
          endAt: Date.now() + seconds * 1000,
          left: seconds,
          done: false,
          stepId: opts.stepId,
          remote: opts.remote,
        },
      ]);
      setNow(Date.now());
      return id;
    },
    [],
  );
  const remove = useCallback((id: string) => setTimers((l) => l.filter((t) => t.id !== id)), []);
  const toggle = useCallback(
    (id: string) =>
      setTimers((l) =>
        l.map((t) => {
          if (t.id !== id || t.done) return t;
          return t.endAt === null
            ? { ...t, endAt: Date.now() + t.left * 1000 }
            : { ...t, left: remaining(t), endAt: null };
        }),
      ),
    [],
  );
  const extend = useCallback(
    (id: string, seconds: number) =>
      setTimers((l) =>
        l.map((t) =>
          t.id !== id
            ? t
            : t.done
              ? { ...t, done: false, total: seconds, left: seconds, endAt: Date.now() + seconds * 1000 }
              : t.endAt === null
                ? { ...t, left: t.left + seconds, total: t.total + seconds }
                : { ...t, endAt: t.endAt + seconds * 1000, total: t.total + seconds },
        ),
      ),
    [],
  );
  return { timers, now, add, remove, toggle, extend, running };
}
