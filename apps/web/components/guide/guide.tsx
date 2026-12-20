"use client";
/**
 * Cook-along: her recipe, one step at a time, for someone standing at a
 * stove with wet hands. Big type, big buttons, voice in and out, several
 * timers, and doubts answered from her own words. Signed-in sessions use the service for voice and vision.
 * The offline guide shares its step and timer rules.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  ChefHat,
  Clock,
  Flame,
  Leaf,
  Lock,
  MessageCircleQuestion,
  Mic,
  MicOff,
  RotateCcw,
  Timer,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { ServerMessage } from "@svaad/contracts";
import { client } from "@/lib/api";
import { load, save } from "@/lib/api/store";
import { useApp, useLoad } from "@/lib/app";
import { NutritionLine } from "@/components/health/line";
import { healthOf } from "@/lib/health";
import { summarize, swapsForStep } from "@svaad/contracts/health";
import { bi, clockText, pick, quantityText, type Bi, type Book } from "@/lib/model";
import { connect, serviceSessions, type Link as SessionLink } from "@/lib/session/link";
import { canListen, command, hush, listen, say, Speaker, startMic } from "@/lib/session/media";
import { GuideFlow, guideCommand, stepDuration, type GuideReply } from "@svaad/contracts/guide";
import { answer, cameraAnswer } from "@/lib/guide/answer";
import { guideGap } from "@/lib/guide/feedback";
import { CookReport } from "./feedback";
import { chime, useTimers, type KitchenTimer } from "@/lib/guide/timers";
import { Stamp } from "@/components/ui/stamp";
import { Cover } from "@/components/ui/plate";
import { AnswerCard, AskSheet, CameraSheet, TimerChips } from "./parts";

export function CookAlong({ id }: { id: string }) {
  const { t } = useApp();
  const { data: book, loading, error } = useLoad(() => client.book(id), [id]);
  if (loading)
    return (
      <div className="guide g-center" role="status">
        <ChefHat className="g-loading-icon" aria-hidden />
        <p>{t("Opening the recipe…", "उनकी विधि खुल रही है…")}</p>
      </div>
    );
  if (error || !book)
    return (
      <div className="guide g-center">
        <h1 className="display g-title">{t("This recipe could not be found", "यह विधि नहीं मिली")}</h1>
        {error && <p className="g-dim">{error}</p>}
        <Link href="/market" className="btn primary big">
          {t("Back to the market", "बाज़ार लौटें")}
        </Link>
      </div>
    );
  if (!book.unlocked)
    return (
      <div className="guide g-center">
        <Lock className="g-loading-icon" aria-hidden />
        <h1 className="display g-title">{t("Cook along after you buy this book", "किताब लेने के बाद साथ में पकाएँ")}</h1>
        <p className="g-dim">
          {t(
            "The full method, timers and voice guide open once the book is yours.",
            "पूरी विधि, टाइमर और आवाज़ वाला गाइड किताब आपकी होने पर खुलेगा।",
          )}
        </p>
        <Link href={`/market/${book.id}`} className="btn primary big">
          {t("See the book", "किताब देखें")}
        </Link>
      </div>
    );
  if (!book.ledger.steps.length)
    return (
      <div className="guide g-center">
        <h1 className="display g-title">{t("This recipe has no steps yet", "इस विधि में अभी कदम नहीं हैं")}</h1>
        <Link href={`/book/${book.id}`} className="btn primary big">
          {t("Back to the book", "किताब पर लौटें")}
        </Link>
      </div>
    );
  return <Guide key={book.id} book={book} />;
}

type Phase = "intro" | "cook" | "done";
type QA = { id: string; q: string; a?: Bi; photo?: string; pending?: boolean };

const QUESTION = /\?|\b(kitna|kitni|kitne|kab|kaise|kya|kyun|how|what|when|why|should|aanch|flame)\b|कितना|कितनी|कब|कैसे|क्या|क्यों/i;

function Guide({ book }: { book: Book }) {
  const { t, b, lang, toggleLang, toast, user } = useApp();
  const router = useRouter();
  const ledger = book.ledger;
  const steps = ledger.steps;
  const other = lang === "hi" ? "en" : "hi";
  const [offline, setOffline] = useState(false);
  const live = serviceSessions && !!user?.token && !offline;
  const flow = useRef(new GuideFlow(ledger, lang, false));
  const localReply = useRef<(reply: GuideReply) => void>(() => {});
  const feedbackEnabled = !book.remote || !!user?.token;

  const [phase, setPhase] = useState<Phase>("intro");
  const [index, setIndex] = useState(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const [voice, setVoice] = useState(true);
  const [handsFree, setHandsFree] = useState(false);
  const [heard, setHeard] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [asking, setAsking] = useState(false);
  const [askListening, setAskListening] = useState(false);
  const [camera, setCamera] = useState<null | { requestId?: string; prompt?: string }>(null);
  const [qa, setQa] = useState<QA[]>([]);
  const [caption, setCaption] = useState("");
  const [serverStt, setServerStt] = useState(false);
  const [connected, setConnected] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [cooked, setCooked] = useState<number | null>(null);
  const [savedProgress, setSavedProgress] = useState<{ index: number; checked: string[] } | null>(null);
  const [progressReady, setProgressReady] = useState(false);

  useEffect(() => {
    // Restore browser-only progress after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSavedProgress(load<{ index: number; checked: string[] } | null>(`guide.progress.${book.id}`, null));
    setProgressReady(true);
  }, [book.id]);
  useEffect(() => {
    if (progressReady && phase === "cook") save(`guide.progress.${book.id}`, { index, checked: [...checked] });
    if (progressReady && phase === "done") save(`guide.progress.${book.id}`, null);
  }, [progressReady, phase, index, checked, book.id]);
  const [unclear, setUnclear] = useState<Record<string, "saving" | "sent">>({});

  const step = steps[Math.min(index, steps.length - 1)];
  const linkRef = useRef<SessionLink | null>(null);
  const speakerRef = useRef<Speaker | null>(null);
  const stopSay = useRef<() => void>(() => {});
  const speakingRef = useRef(false);

  // ---------- speech out (demo) ----------
  const speak = useCallback(
    (text: string) => {
      if (!voice) return;
      stopSay.current();
      speakingRef.current = true;
      setSpeaking(true);
      stopSay.current = say(text, lang, () => {
        speakingRef.current = false;
        setSpeaking(false);
      });
    },
    [voice, lang],
  );
  const silence = useCallback(() => {
    stopSay.current();
    hush();
    speakerRef.current?.stop();
    speakingRef.current = false;
    setSpeaking(false);
  }, []);

  // ---------- timers ----------
  const onTimerDone = useCallback(
    (tm: KitchenTimer) => {
      chime();
      navigator.vibrate?.([300, 150, 300]);
      if (tm.remote && live) {
        linkRef.current?.send({ type: "timer.done", timerId: tm.id });
        return;
      }
      if (!live && tm.stepId && (tm.remote || tm.id.startsWith("step-"))) {
        localReply.current(flow.current.elapsed(tm.stepId));
        return;
      }
      const label = pick(tm.label, lang);
      speak(lang === "hi" ? `${label} हो गया` : `${label} is done`);
    },
    [lang, speak, live],
  );
  const { timers, now, add, remove, toggle, extend, running } = useTimers(onTimerDone, book.id);
  useEffect(() => {
    if (!running) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  const stepSeconds = stepDuration(step);
  const stepTimer = timers.find(x => x.stepId === step.id && (x.remote || x.id.startsWith("step-")));
  useEffect(() => {
    flow.current.lang = lang;
    localReply.current = (r) => {
      const f = flow.current;
      setIndex(f.index);
      setCaption(r.say);
      if (r.seconds) add(r.seconds, bi(`Step ${f.index+1}`, `कदम ${f.index+1}`), { id:"step-"+f.step.id, stepId:f.step.id });
      if (r.camera) setCamera({prompt:r.camera});
      speak(r.say);
      if (r.end) setPhase("done");
    };
  }, [add, speak, lang]);

  const respond = useCallback((text: string) => {
    if (live) {
      linkRef.current?.send({type:"text.input",text});
      return true;
    }
    const cmd = guideCommand(text);
    if (!cmd) return false;
    localReply.current(flow.current.respond(cmd));
    return true;
  }, [live]);
  const go = useCallback((delta: 1 | -1) => {
    silence();
    setDir(delta);
    setQa([]);
    const action = delta === 1 ? "next" : "previous";
    if (live) linkRef.current?.send({type:"guide.control",action});
    else localReply.current(flow.current.respond(action));
  }, [live, silence]);
  const repeat = useCallback(() => {
    if (live) linkRef.current?.send({type:"guide.control", action:"repeat"});
    else localReply.current(flow.current.respond("repeat"));
  }, [live]);

  // ---------- doubts ----------
  const flagStep = async () => {
    setUnclear((prev) => ({ ...prev, [step.id]: "saving" }));
    try {
      await client.leaveFeedback(book.id, { kind: "unclear", stepId: step.id });
      setUnclear((prev) => ({ ...prev, [step.id]: "sent" }));
    } catch {
      setUnclear((prev) => {
        const next = { ...prev };
        delete next[step.id];
        return next;
      });
      toast(t("Couldn’t save feedback. Try again.", "राय सहेज नहीं पाए। फिर कोशिश करें।"), "error");
    }
  };

  const ask = useCallback(
    (q: string) => {
      setAsking(false);
      setAskListening(false);
      const id = Math.random().toString(36).slice(2);
      if (live) {
        setQa((l) => [{ id, q, pending: true }, ...l].slice(0, 4));
        linkRef.current?.send({ type: "text.input", text: q });
        return;
      }
      const a = answer(q, ledger, index);
      const gap = guideGap(q, a, ledger, index);
      if (gap) void client.leaveFeedback(book.id, gap).catch(() => {
        toast(t("Couldn’t save your question.", "आपका सवाल सहेज नहीं पाए।"), "error");
      });
      setQa((l) => [{ id, q, a: a.text }, ...l].slice(0, 4));
      speak(pick(a.text, lang));
    },
    [live, ledger, index, lang, speak, book.id, toast, t],
  );
  const photo = (jpeg: string) => {
    const req = camera?.requestId;
    setCamera(null);
    const url = "data:image/jpeg;base64," + jpeg;
    if (live) {
      linkRef.current?.send({
        type: "camera.frame",
        jpeg,
        reason: req ? "requested" : "cook",
        ...(req ? { requestId: req } : {}),
        ...(step ? { stepId: step.id } : {}),
      });
      setQa((l) => [{ id: Math.random().toString(36).slice(2), q: t("Photo of the pan", "कड़ाही की फ़ोटो"), photo: url, pending: true }, ...l].slice(0, 4));
      return;
    }
    const cue = cameraAnswer(step);
    const a = bi("Offline guide. I can't analyse this photo. " + cue.en, "ऑफ़लाइन गाइड फ़ोटो की जाँच नहीं कर सकता। " + cue.hi);
    setQa((l) => [{ id: Math.random().toString(36).slice(2), q: t("Is this right?", "क्या यह ठीक है?"), a, photo: url }, ...l].slice(0, 4));
    speak(pick(a, lang));
  };
  const closeCamera = () => {
    if (camera?.requestId) linkRef.current?.send({ type: "camera.unavailable", requestId: camera.requestId });
    setCamera(null);
  };

  // Latest handlers for long-lived listeners.
  const actions = useRef({ go, repeat, ask, silence });
  useEffect(() => {
    actions.current = { go, repeat, ask, silence };
  }, [go, repeat, ask, silence]);

  // ---------- hands-free commands (browser recognition) ----------
  const browserListening = phase === "cook" && handsFree && !asking && !camera && (!live || (connected && !serverStt));
  useEffect(() => {
    if (!browserListening) return;
    const stop = listen(
      lang,
      (text, final) => {
        if (speakingRef.current) return; // do not hear our own voice
        setHeard(text);
        if (!final) return;
        const cmd = command(text);
        const a = actions.current;
        if (cmd === "stop") a.silence();
        else if (!respond(text) && QUESTION.test(text)) a.ask(text.trim());
      },
      (reason) => {
        if (reason) {
          setHandsFree(false);
          toast(t("Voice commands are off. Use the buttons.", "आवाज़ से चलाना बंद है। बटन इस्तेमाल करें।"));
        }
      },
    );
    return stop;
  }, [browserListening, lang, toast, t, respond]);

  // One question by voice from the Ask sheet.
  useEffect(() => {
    if (!asking || (live && serverStt) || !canListen()) return;
    let got = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAskListening(true);
    setHeard("");
    const stop = listen(
      lang,
      (text, final) => {
        setHeard(text);
        if (final && !got && text.trim()) {
          got = true;
          stop();
          actions.current.ask(text.trim());
        }
      },
      () => setAskListening(false),
    );
    const give = setTimeout(() => {
      stop();
      setAskListening(false);
    }, 15000);
    return () => {
      clearTimeout(give);
      stop();
    };
  }, [asking, live, serverStt, lang]);

  // ---------- realtime service (guide mode) ----------
  const emit = useRef<(e: ServerMessage) => void>(() => {});
  // Refresh the handler after each render so it sees current state.
  useEffect(() => {
  emit.current = (e: ServerMessage) => {
    switch (e.type) {
      case "session.ready":
        setConnected(true);
        setServerStt(e.providers.stt !== "none");
        break;
      case "session.ended":
        setConnected(false);
        setServerStt(false);
        setPhase("done");
        break;
      case "guide.step":
        setCamera(null);
        setQa([]);
        setDir(e.stepIndex >= index ? 1 : -1);
        setIndex(Math.max(0, Math.min(e.stepIndex, steps.length - 1)));
        break;
      case "agent.say":
        setCaption(e.text);
        if (e.intent !== "answer") setQa(list => list.filter(x => !x.pending));
        if (e.intent === "answer")
          setQa((l) => {
            // A repeated utteranceId is the same reply growing sentence by sentence.
            const same = l.findIndex((x) => x.id === e.utteranceId);
            if (same >= 0) {
              const next = [...l];
              next[same] = { ...next[same], a: bi(e.text, e.text) };
              return next;
            }
            const i = l.findIndex((x) => x.pending);
            if (i < 0) return [{ id: e.utteranceId, q: t("Svaad", "Svaad"), a: bi(e.text, e.text) }, ...l].slice(0, 4);
            const next = [...l];
            next[i] = { ...next[i], id: e.utteranceId, a: bi(e.text, e.text), pending: false };
            return next;
          });
        break;
      case "stt.partial":
      case "stt.final":
        setHeard(e.text);
        if (e.type === "stt.final") setAsking(false);
        break;
      case "tts.audio":
        if (voice) speakerRef.current?.push(e);
        break;
      case "tts.end":
        if (voice) speakerRef.current?.end(e.utteranceId);
        else linkRef.current?.send({type:"client.playback",utteranceId:e.utteranceId,state:"ended"});
        break;
      case "tts.stop":
        speakerRef.current?.stop();
        break;
      case "timer.set":
        add(e.seconds, e.label, { id: e.timerId, stepId: e.stepId, remote: true });
        break;
      case "timer.cancel":
        remove(e.timerId);
        break;
      case "agent.request_camera":
        setCamera({ requestId: e.requestId, prompt: e.prompt });
        break;
      case "error":
        if (e.code === "stt_unavailable") setServerStt(false);
        if (e.code !== "stt_unavailable") setQa(list => list.filter(x => !x.pending));
        toast(e.message, "error");
        break;
    }
  };
  });

  const createSpeaker = () => new Speaker((utteranceId, state) => {
      linkRef.current?.send({ type: "client.playback", utteranceId, state });
      speakingRef.current = state === "started";
      setSpeaking(state === "started");
    });
  useEffect(() => {
    if (!live || phase !== "cook") return;
    const speaker = speakerRef.current ?? createSpeaker();
    speaker.unlock();
    speakerRef.current = speaker;
    const link = connect(
      {
        mode: "guide", lang, guideStep: index, learnerName: user?.name?.slice(0, 48),
        ...(book.remote ? { recipeId: book.id } : { recipeId: "sample:" + ledger.id, sampleLedger: ledger }),
      },
      (e) => emit.current(e),
      (reason, failed) => {
        setConnected(false);
        if (failed) {
          setQa(list => list.filter(x => !x.pending));
          setOffline(true);
          toast(t("Switched to offline steps. ", "ऑफ़लाइन गाइड चालू है। ") + reason, "error");
        }
      },
    );
    linkRef.current = link;
    return () => {
      link.close();
      speaker.close();
      linkRef.current = null;
      speakerRef.current = null;
    };
    // Connect once per cooking run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, phase === "cook"]);

  useEffect(() => {
    if (!offline) return;
    flow.current.index = index;
    for (const tm of timers) if (tm.remote && tm.stepId) flow.current.clocks.set(tm.stepId, tm.done ? "elapsed" : "running");
  }, [offline, index, timers]);

  const micRequested = handsFree || asking;
  // Keep one stream open while listening or asking a doubt.
  useEffect(() => {
    if (!live || !connected || !serverStt || !micRequested || phase !== "cook") return;
    let stop: (() => void) | undefined;
    let alive = true;
    startMic((pcm) => linkRef.current?.audio(pcm))
      .then((s) => (alive ? (stop = s) : s()))
      .catch(() => {
        setHandsFree(false);
        setAsking(false);
        toast(t("The microphone could not start", "माइक चालू नहीं हुआ"), "error");
      });
    return () => {
      alive = false;
      stop?.();
    };
  }, [live, connected, serverStt, micRequested, phase, toast, t]);

  // ---------- screen awake ----------
  useEffect(() => {
    if (phase !== "cook" || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const get = () =>
      navigator.wakeLock
        .request("screen")
        .then((l) => (lock = l))
        .catch(() => undefined);
    void get();
    const vis = () => document.visibilityState === "visible" && void get();
    document.addEventListener("visibilitychange", vis);
    return () => {
      document.removeEventListener("visibilitychange", vis);
      void lock?.release().catch(() => undefined);
    };
  }, [phase]);

  // Stop talking when leaving.
  useEffect(() => () => hush(), []);

  // ---------- keyboard and swipe ----------
  useEffect(() => {
    if (phase !== "cook") return;
    const key = (e: KeyboardEvent) => {
      if (asking || camera || (e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === "ArrowRight") actions.current.go(1);
      else if (e.key === "ArrowLeft") actions.current.go(-1);
      else if (e.key.toLowerCase() === "r") actions.current.repeat();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [phase, asking, camera]);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  const exit = () => {
    if (running && !window.confirm(t("A timer is still running. Leave anyway?", "टाइमर अभी चल रहा है। फिर भी बाहर जाएँ?"))) return;
    silence();
    router.push(`/book/${book.id}`);
  };

  const begin = (start = 0) => {
    setQa([]);
    setHeard("");
    setCaption("");
    setIndex(start);
    for (const tm of timers) if (tm.done) remove(tm.id);
    flow.current = new GuideFlow(ledger, lang, false);
    if (!live) {
      for (const tm of timers) if (!tm.done && tm.id.startsWith("step-") && tm.stepId) flow.current.clocks.set(tm.stepId, "running");
      localReply.current(flow.current.begin(user?.name, start));
    }
    // A tap is the gesture browsers need for audio and the microphone.
    if (live) {
      speakerRef.current ??= createSpeaker();
      speakerRef.current.unlock();
    }
    setHandsFree(canListen() || live);
    setPhase("cook");
  };

  const resume = () => {
    if (savedProgress) {
      setChecked(new Set(savedProgress.checked));
    }
    begin(Math.max(0, Math.min(savedProgress?.index ?? 0, steps.length - 1)));
  };

  const stepIngredients = useMemo(
    () => (step ? ledger.ingredients.filter((i) => step.ingredientIds.includes(i.id)) : []),
    [step, ledger.ingredients],
  );
  // Svaad's own lighter options, shown at the step that uses the ingredient. Never the cook's method.
  const nutrition = useLoad(() => client.nutrition(book.id), [book.id]);
  const lighter = useMemo(() => (step ? swapsForStep(step, nutrition.data?.swaps ?? []) : []), [step, nutrition.data]);
  const health = useMemo(() => (nutrition.data ? summarize(nutrition.data) : healthOf(book)), [nutrition.data, book]);

  // ---------- render ----------
  const title = b(ledger.dish.name);
  const top = (
    <header className="g-top">
      <button className="g-round" onClick={phase === "cook" ? exit : () => router.push(`/book/${book.id}`)} aria-label={t("Leave cook-along", "बाहर जाएँ")}>
        <X aria-hidden />
      </button>
      <div className="g-top-title">
        <span className="g-top-dish">{title}</span>
        {phase === "cook" && (
          <span className="g-top-step num">
            {t(`Step ${index + 1} of ${steps.length}`, `कदम ${index + 1} / ${steps.length}`)}
          </span>
        )}
      </div>
      <button
        className="g-round"
        onClick={() => {
          if (voice) silence();
          setVoice((v) => !v);
        }}
        aria-pressed={voice}
        aria-label={voice ? t("Mute the voice guide", "आवाज़ बंद करें") : t("Turn the voice guide on", "आवाज़ चालू करें")}
      >
        {voice ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
      </button>
      <button className="g-lang" onClick={() => {
        toggleLang();
        if (live && connected) linkRef.current?.send({type:"guide.control", action:"repeat", lang:other});
      }}>
        {lang === "hi" ? "EN" : "हि"}
        <span className="sr-only">{lang === "hi" ? "Switch to English" : "हिन्दी में देखें"}</span>
      </button>
    </header>
  );

  if (phase === "intro")
    return (
      <div className="guide on-dark">
        {top}
        <main className="g-intro" id="content">
          <div className="g-intro-hero">
            <Cover art={book.art} cover={book.cover} alt="" className="g-intro-art" priority />
            <div>
              <p className="g-kicker">{t("Cook along with", "साथ में पकाइए")} {b(book.cookName)}</p>
              <h1 className="display g-intro-title">{title}</h1>
              <ul className="g-facts">
                {ledger.servings.text && (
                  <li>
                    <ChefHat aria-hidden />
                    <span>
                      {t("Serves", "कितने लोग")}: “{ledger.servings.text}”
                    </span>
                    <Stamp p={ledger.servings.provenance} />
                  </li>
                )}
                {ledger.totalTimeMin && (
                  <li>
                    <Clock aria-hidden />
                    <span>{t(`About ${ledger.totalTimeMin} min`, `लगभग ${ledger.totalTimeMin} मिनट`)}</span>
                  </li>
                )}
                <li>
                  <Check aria-hidden />
                  <span>{t(`${steps.length} steps`, `${steps.length} कदम`)}</span>
                </li>
              </ul>
              <NutritionLine h={health} tags={3} className="g-health" />
            </div>
          </div>

          <section className="g-need" aria-labelledby="need">
            <h2 id="need" className="display">{t("What you need", "क्या-क्या चाहिए")}</h2>
            <p className="g-dim">{t("Tap each one as you set it out.", "हर चीज़ रखते ही उस पर टैप करें।")}</p>
            <ul className="g-need-list">
              {ledger.ingredients.map((ing) => {
                const q = quantityText(ing.quantity);
                const on = checked.has(ing.id);
                return (
                  <li key={ing.id}>
                    <button
                      className={"g-need-item" + (on ? " on" : "")}
                      aria-pressed={on}
                      onClick={() =>
                        setChecked((s) => {
                          const n = new Set(s);
                          if (n.has(ing.id)) n.delete(ing.id);
                          else n.add(ing.id);
                          return n;
                        })
                      }
                    >
                      <span className="g-check" aria-hidden>
                        {on && <Check />}
                      </span>
                      <span className="g-need-name">
                        {b(ing.name)}
                        {pick(ing.name, other) && pick(ing.name, other) !== b(ing.name) && <small lang={other}>{pick(ing.name, other)}</small>}
                      </span>
                      <span className="g-need-qty">
                        <span>{q.words || t("not said", "नहीं बताया")}</span>
                        <Stamp p={ing.quantity.provenance} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {ledger.utensils.length > 0 && (
              <p className="g-utensils">
                <strong>{t("Utensils", "बर्तन")}:</strong> {ledger.utensils.map((u) => b(u.name)).join(", ")}
              </p>
            )}
          </section>

          <section className="g-how" aria-label={t("How the guide works", "गाइड कैसे चलता है")}>
            <p>
              <Volume2 aria-hidden />
              {t("Svaad reads each step aloud in the cook's own words.", "Svaad हर कदम उनकी ही बातों में पढ़कर सुनाएगा।")}
            </p>
            <p>
              <Mic aria-hidden />
              {canListen() || live
                ? t("Say “yes” when you start a timed step or finish an untimed one. Ask questions anytime.", "टाइमर शुरू करने या बिना टाइमर वाला कदम पूरा करने पर “हाँ” कहें। कभी भी सवाल पूछें।")
                : t("Voice commands need Chrome or Edge. The big buttons work everywhere.", "आवाज़ से चलाने के लिए Chrome या Edge चाहिए। बड़े बटन हर जगह चलते हैं।")}
            </p>
            <p><Camera aria-hidden />{live ? t("Show a photo anytime for a step check. You choose when to send it.", "जाँच के लिए कभी भी अपनी मर्ज़ी से फ़ोटो भेजें।") : t("Offline guide uses recipe cues only. Sign in for live photo checks.", "ऑफ़लाइन गाइड केवल विधि के संकेत पढ़ता है। फ़ोटो जाँचने के लिए लॉग इन करें।")}</p>
            <p>
              <Timer aria-hidden />
              {t("Timers keep running while you move between steps.", "कदम बदलने पर भी टाइमर चलते रहते हैं।")}
            </p>
          </section>
        </main>
        <div className="g-dock single">
          {savedProgress && <button className="btn secondary big block" onClick={resume}>{t(`Resume at step ${savedProgress.index + 1}`, `${savedProgress.index + 1} कदम से जारी रखें`)}</button>}
          <button className="btn primary big block g-start" onClick={() => { setIndex(0); setSavedProgress(null); begin(); }}>
            <ChefHat aria-hidden />
            {t("Start cooking", "पकाना शुरू करें")}
          </button>
        </div>
      </div>
    );

  if (phase === "done")
    return (
      <div className="guide on-dark">
        {top}
        <main className="g-done" id="content">
          <Cover art={book.art} cover={book.cover} alt="" className="g-done-art" />
          <p className="g-kicker">{t("All steps done", "सारे कदम पूरे")}</p>
          <h1 className="display g-title">
            {t("You cooked ", "आपने बनाई ")}
            {title}
          </h1>
          <p className="g-dim">
            {t(
              `Taste it the way ${pick(book.cookName, "en").split(" ")[0]} would, and add a little more of what it needs.`,
              `${pick(book.cookName, "hi").split(" ")[0]} जी की तरह चखिए, और जो कम लगे, थोड़ा और डालिए।`,
            )}
          </p>
          {cooked === null ? (
            <button
              className="btn primary big"
              onClick={async () => {
                try {
                  setCooked(await client.markCooked(book.id));
                } catch {
                  toast(t("Could not save that. Try again.", "सहेजा नहीं जा सका। फिर कोशिश करें।"), "error");
                }
              }}
            >
              <ChefHat aria-hidden />
              {t("I cooked it", "मैंने बनाई")}
            </button>
          ) : (
            <p className="g-cooked" role="status">
              <Check aria-hidden />
              {t(`Counted. Cooked ${cooked} times now.`, `गिन लिया। अब ${cooked} बार बनाई गई।`)}
            </p>
          )}
          {feedbackEnabled ? <CookReport id={book.id} local={!book.remote} /> : (
            <Link className="btn secondary" href={`/auth?next=/guide/${book.id}`}>
              {t("Sign in to send feedback", "राय देने के लिए लॉग इन करें")}
            </Link>
          )}
          <div className="g-done-links">
            <button className="btn secondary big" onClick={() => { begin(); setUnclear({}); setCooked(null); }}>
              <RotateCcw aria-hidden />
              {t("Start again", "फिर से शुरू करें")}
            </button>
            <Link className="btn secondary big" href={`/book/${book.id}`}>
              {t("Back to the book", "किताब पर लौटें")}
            </Link>
            <Link className="btn quiet" href="/market">
              {t("Find another recipe", "दूसरी विधि ढूँढें")}
            </Link>
          </div>
        </main>
      </div>
    );

  const latest = qa[0];
  return (
    <div className="guide on-dark">
      {top}
      <div className="g-progress" aria-hidden>
        {steps.map((s, i) => (
          <span key={s.id} className={i < index ? "past" : i === index ? "now" : ""} />
        ))}
      </div>

      <div className="g-status">
        <button
          className={"g-mic" + (handsFree ? " on" : "")}
          onClick={() => setHandsFree((v) => !v)}
          aria-pressed={handsFree}
          disabled={!canListen() && !live}
        >
          {handsFree ? <Mic aria-hidden /> : <MicOff aria-hidden />}
          <span>
            {!canListen() && !live
              ? t("Voice commands unavailable", "आवाज़ से चलाना उपलब्ध नहीं")
              : handsFree
                ? speaking
                  ? t("Svaad is speaking", "Svaad बोल रहा है")
                  : t("Listening", "सुन रही हूँ")
                : t("Hands-free is off", "बिना हाथ लगाए चलाना बंद")}
          </span>
        </button>
        {heard && handsFree && <span className="g-heard">“{heard}”</span>}
        {live && !connected && <span className="g-heard">{t("Connecting…", "जुड़ रहे हैं…")}</span>}
      </div>

      {(timers.length > 0 || stepSeconds) && (
        <TimerChips
          timers={timers}
          now={now}
          onToggle={toggle}
          onRemove={(id) => {
            const tm = timers.find(x => x.id === id);
            if (tm && !tm.done && tm.stepId) {
              if (tm.remote && live) linkRef.current?.send({type:"timer.done", timerId:id, cancelled:true});
              else if (tm.remote || id.startsWith("step-")) flow.current.cancel(tm.stepId);
            }
            remove(id);
          }}
          onExtend={(id, sec) => {
            const tm = timers.find(x => x.id === id);
            if (tm?.done) add(sec, tm.label);
            else extend(id, sec);
          }}
          onAdd={(sec) =>
            add(sec, bi(`${Math.round(sec / 60)} min timer`, `${Math.round(sec / 60)} मिनट टाइमर`), {
              stepId: step?.id,
            })
          }
        />
      )}

      <main
        className="g-stage"
        id="content"
        onPointerDown={(e) => (swipe.current = { x: e.clientX, y: e.clientY })}
        onPointerUp={(e) => {
          const s = swipe.current;
          swipe.current = null;
          if (!s) return;
          const dx = e.clientX - s.x;
          if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(e.clientY - s.y) * 1.5) go(dx < 0 ? 1 : -1);
        }}
      >
        <article key={step.id} className={"g-step " + (dir === 1 ? "from-right" : "from-left")} aria-live="polite">
          <p className="g-step-num">{t(`Step ${index + 1}`, `कदम ${index + 1}`)}</p>
          <h1 className="display g-action">{b(step.action)}</h1>
          {pick(step.action, other) && pick(step.action, other) !== b(step.action) && (
            <p className={"g-action-other" + (other === "hi" ? " hindi" : "")} lang={other}>
              {pick(step.action, other)}
            </p>
          )}

          {step.sensoryCues.length > 0 && (
            <section className="g-cues">
              <h2>{t("You'll know when", "पहचान")}</h2>
              <ul>
                {step.sensoryCues.map((c, i) => (
                  <li key={i}>
                    {b(c)}
                    {pick(c, other) && pick(c, other) !== b(c) && <small lang={other}>{pick(c, other)}</small>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="g-chips">
            {step.heat && (
              <span className="g-chip heat">
                <Flame aria-hidden />
                {t("Flame", "आँच")}: {b({ low: bi("low", "धीमी"), medium: bi("medium", "मध्यम"), high: bi("high", "तेज़"), off: bi("off", "बंद") }[step.heat])}
              </span>
            )}
            {(step.durationText || step.durationSec) && (
              <span className="g-chip">
                <Clock aria-hidden />{t("Cook's cue:", "रसोइये का संकेत:")} “{step.durationText || `${Math.round((step.durationSec || 0) / 60)} min`}”
                <Stamp p={step.durationProvenance} />
              </span>
            )}
            {step.timedSec && (
              <span className="g-chip" title={t("Measured by Svaad's clock when the cook made it", "बनाते समय स्वाद की घड़ी से नापा")}>
                <Clock aria-hidden />
                {t("Recorded time:", "दर्ज समय:")} {clockText(step.timedSec, lang)}
              </span>
            )}
          </div>

          {caption && caption !== latest?.a?.en && <p role="status" className="g-caption">{caption}</p>}
          <div className="g-dock-row g-confirm">
            <button className="g-ask" disabled={live && !connected} onClick={() => respond("yes")}>{t("Yes", "हाँ")}</button>
            <button className="g-ask" disabled={live && !connected} onClick={() => respond("no")}>{t("Not yet", "अभी नहीं")}</button>
          </div>
          {stepSeconds && !stepTimer && (
            <button className="g-offer" disabled={live && !connected} onClick={() => respond("yes")}>
              <Timer aria-hidden />
              <span>
                {t(`Start ${clockText(stepSeconds, lang)} reminder`, `${clockText(stepSeconds, lang)} का रिमाइंडर लगाएँ`)}
                <small>{t("Check the cook’s cues when it rings.", "घंटी पर रसोइये के संकेत जाँचें।")}</small>
              </span>
            </button>
          )}

          {stepIngredients.length > 0 && (
            <section className="g-ings">
              <h2>{t("In this step", "इस कदम में")}</h2>
              <ul>
                {stepIngredients.map((ing) => {
                  const q = quantityText(ing.quantity);
                  return (
                    <li key={ing.id}>
                      <span className="g-ing-name">{b(ing.name)}</span>
                      <span className="g-ing-qty">
                        {q.words ? `“${q.words}”` : t("not said", "नहीं बताया")}
                        {q.norm && <small>{q.norm}</small>}
                      </span>
                      <Stamp p={ing.quantity.provenance} />
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {step.tips.length > 0 && (
            <section className="g-tips">
              <h2>{t("Cook's tip", "उनकी सलाह")}</h2>
              {step.tips.map((tip, i) => (
                <p key={i}>{b(tip)}</p>
              ))}
            </section>
          )}

          {lighter.length > 0 && (
            <section className="g-light">
              <h2>
                <Leaf aria-hidden /> {t("A lighter way: Svaad's suggestion", "हल्का तरीका: Svaad का सुझाव")}
              </h2>
              {lighter.map((s, i) => (
                <p key={i}>{b(s)}</p>
              ))}
              <small>{t("Optional. The cook's method above stays exactly as she made it.", "ज़रूरी नहीं। ऊपर की विधि वैसी ही है जैसी उन्होंने बनाई।")}</small>
            </section>
          )}


          {latest && <AnswerCard q={latest.q} a={latest.a} photo={latest.photo} pending={latest.pending} />}
          {feedbackEnabled && (
            <button className="btn quiet g-unclear" disabled={!!unclear[step.id]} onClick={flagStep}>
              {unclear[step.id] === "sent" ? <Check aria-hidden /> : <MessageCircleQuestion aria-hidden />}
              {unclear[step.id] === "saving" ? t("Saving…", "सहेज रहे हैं…") :
                unclear[step.id] === "sent" ? t("Feedback saved", "राय सहेजी गई") :
                t("This step was unclear", "यह कदम समझ नहीं आया")}
            </button>
          )}
        </article>
      </main>

      <div className="g-dock">
        <div className="g-dock-row g-dock-ask">
          <button className="g-ask" disabled={live && !connected} onClick={() => setAsking(true)}>
            <MessageCircleQuestion aria-hidden />
            {t("Ask a doubt", "सवाल पूछें")}
          </button>
          <button className="g-ask cam" disabled={live && !connected} onClick={() => setCamera({})} aria-label={t("Show the pan on camera", "कैमरे पर कड़ाही दिखाएँ")}>
            <Camera aria-hidden />
            <span className="g-ask-cam-label">{t("Show", "दिखाएँ")}</span>
          </button>
        </div>
        <div className="g-dock-row nav">
          <button className="g-nav back" onClick={() => go(-1)} disabled={index === 0} aria-label={t("Previous step", "पिछला कदम")}>
            <ArrowLeft aria-hidden />
            <span>{t("Back", "पीछे")}</span>
          </button>
          <button className="g-nav repeat" disabled={live && !connected} onClick={repeat} aria-label={t("Repeat this step", "यह कदम दोबारा")}>
            <RotateCcw aria-hidden />
            <span>{t("Repeat", "दोबारा")}</span>
          </button>
          <button className="g-nav next" disabled={live && !connected} onClick={() => go(1)}>
            <span>{index === steps.length - 1 ? t("Finish", "पूरा") : t("Next", "आगे")}</span>
            <ArrowRight aria-hidden />
          </button>
        </div>
      </div>

      {asking && !camera && (
        <AskSheet
          heard={heard}
          listening={askListening}
          serverListening={live && serverStt && micRequested}
          onAsk={ask}
          onClose={() => setAsking(false)}
          onCamera={() => {
            setAsking(false);
            setCamera({});
          }}
        />
      )}
      {camera && (
        <CameraSheet
          prompt={camera.prompt}
          onCapture={photo}
          onClose={(failed) => {
            closeCamera();
            if (failed) toast(t("Camera unavailable", "कैमरा उपलब्ध नहीं"), "error");
          }}
        />
      )}
    </div>
  );
}
