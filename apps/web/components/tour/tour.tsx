"use client";
/**
 * Guided walkthrough. It spotlights real parts of the app ([data-tour]
 * elements), reads each step aloud, and follows "next", "back" and
 * "repeat" by voice (Hindi or English) as well as buttons and arrow keys.
 * Start it with startTour() or ?tour=1 on any app route.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Mic, MicOff, Repeat2, Volume2, VolumeX, X } from "lucide-react";
import { useApp, useReducedMotion } from "@/lib/app";
import { load, save } from "@/lib/api/store";
import { canListen, command, hush, listen, say } from "@/lib/session/media";
import { serviceSessions } from "@/lib/session/link";
import { Button } from "@/components/ui/button";

export function startTour() {
  window.dispatchEvent(new CustomEvent("svaad:tour"));
}

type Step = {
  route?: string;
  targets?: string[];
  title: [string, string];
  body: [string, string];
};

const steps: Step[] = [
  {
    route: "/kitchen",
    title: ["Namaste. Let me show you around", "नमस्ते। चलिए आपको सब दिखाते हैं"],
    body: [
      "This takes one minute. Tap Next, or just say \"next\". Say \"repeat\" to hear a step again.",
      "इसमें एक मिनट लगेगा। आगे दबाइए, या बस \"आगे\" बोलिए। दोबारा सुनने के लिए \"दोबारा\" बोलिए।",
    ],
  },
  {
    route: "/kitchen",
    targets: ["kitchen-record"],
    title: serviceSessions ? ["Record a recipe here", "यहाँ से विधि रिकॉर्ड करें"] : ["Try a sample recording", "नमूना रिकॉर्डिंग आज़माएँ"],
    body: serviceSessions ? [
      "Talk as you cook. Svaad asks about missing details and checks before using the camera.",
      "पकाते हुए बोलिए। स्वाद छूटी बातें पूछता है और कैमरे के लिए पहले इजाज़त लेता है।",
    ] : [
      "Play a sample conversation to see how Svaad writes a recipe. Your camera and microphone stay off during the sample.",
      "नमूना बातचीत में देखें स्वाद कैसे रेसिपी लिखता है। नमूने में कैमरा और माइक बंद रहते हैं।",
    ],
  },
  {
    route: "/kitchen",
    targets: ["fridge-ingredients"],
    title: ["What can I make?", "क्या बना सकते हैं?"],
    body: [
      "Say or type what you have. See what you can cook now and which dishes need just one or two more ingredients.",
      "घर में जो है, बोलें या लिखें। देखें अभी क्या बना सकते हैं और किन रेसिपी के लिए बस एक-दो चीज़ें चाहिए।",
    ],
  },
  {
    route: "/market",
    targets: ["tab-market", "rail-market"],
    title: ["The market", "बाज़ार"],
    body: [
      "Filter recipes by nutrition. Cook with a voice guide and tell the cook if a step needs explaining.",
      "पोषण के हिसाब से रेसिपी चुनें। आवाज़ के साथ पकाएँ और कोई कदम समझ न आए तो रसोइये को बताएँ।",
    ],
  },
  {
    route: "/shelf",
    targets: ["tab-shelf", "rail-shelf"],
    title: ["Your shelf", "आपकी किताबें"],
    body: [
      "Your books, drafts and the books you bought live here. From a book you can print, share or publish.",
      "आपकी किताबें, अधूरी विधियाँ और खरीदी हुई किताबें यहाँ रहती हैं। किताब से छापें, बाँटें या बाज़ार में रखें।",
    ],
  },
  {
    targets: ["lang"],
    title: ["Hindi or English", "हिन्दी या अंग्रेज़ी"],
    body: [
      "Switch the language any time. Every book has both on the same page.",
      "भाषा कभी भी बदलिए। हर किताब में एक ही पन्ने पर दोनों होती हैं।",
    ],
  },
  {
    targets: ["help"],
    title: ["Help is always here", "मदद हमेशा यहाँ है"],
    body: [
      "Tap your initial and choose Show me around, and I will walk you through again. That is all. Shall we cook?",
      "अपने नाम के पहले अक्षर को दबाकर ‘मुझे सब दिखाइए’ चुनिए, मैं फिर से सब दिखा दूँगा। बस इतना ही। चलें, पकाएँ?",
    ],
  },
];

function visible(el: Element) {
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  const s = getComputedStyle(el);
  return s.visibility !== "hidden" && s.display !== "none";
}

function findTarget(targets?: string[]) {
  if (!targets) return null;
  for (const name of targets)
    for (const el of document.querySelectorAll(`[data-tour="${name}"]`)) if (visible(el)) return el as HTMLElement;
  return null;
}

type Rect = { top: number; left: number; width: number; height: number };

export function Tour() {
  const { t, lang, user } = useApp();
  const router = useRouter();
  const path = usePathname();
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [voiceOn, setVoiceOn] = useState(true);
  const [mic, setMic] = useState(false);
  const [heard, setHeard] = useState("");
  const [offer, setOffer] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef<Element | null>(null);
  const target = useRef<HTMLElement | null>(null);

  const begin = useCallback(() => {
    returnFocus.current = document.activeElement;
    setOffer(false);
    setI(0);
    setOpen(true);
  }, []);

  const close = useCallback(() => {
    hush();
    setOpen(false);
    setMic(false);
    setRect(null);
    save("tour.done", true);
    (returnFocus.current as HTMLElement | null)?.focus?.();
  }, []);

  // Start from the event or ?tour=1.
  useEffect(() => {
    window.addEventListener("svaad:tour", begin);
    return () => window.removeEventListener("svaad:tour", begin);
  }, [begin]);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("tour") === "1") {
      q.delete("tour");
      const rest = q.toString();
      window.history.replaceState(null, "", path + (rest ? "?" + rest : ""));
      // Opening the tour responds to the URL, an external input.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      begin();
    } else if (path === "/kitchen" && user?.onboarded && !load("tour.done", false) && !load("tour.offered", false)) {
      save("tour.offered", true);
      setOffer(true);
    }
  }, [path, begin, user?.onboarded]);

  const step = steps[i];

  // Move to the step's route, then find and measure its target.
  useEffect(() => {
    if (!open) return;
    if (step.route && path !== step.route) {
      router.push(step.route);
      return;
    }
    let alive = true;
    const started = Date.now();
    target.current = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRect(null);
    const seek = () => {
      if (!alive) return;
      const el = findTarget(step.targets);
      if (el) {
        target.current = el;
        const r = el.getBoundingClientRect();
        if (r.top < 64 || r.bottom > window.innerHeight - 80) el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
        measure();
      } else if (step.targets && Date.now() - started < 3000) setTimeout(seek, 120);
    };
    const measure = () => {
      const el = target.current;
      if (!el || !alive) return;
      const r = el.getBoundingClientRect();
      setRect({ top: r.top - 8, left: r.left - 8, width: r.width + 16, height: r.height + 16 });
    };
    seek();
    const tick = setInterval(measure, 250);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, { passive: true });
    return () => {
      alive = false;
      clearInterval(tick);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure);
    };
  }, [open, i, path, step, router, reduce]);

  // Narrate each step and move focus to it.
  const speak = useCallback(() => {
    if (!voiceOn) return;
    say(`${t(step.title[0], step.title[1])}. ${t(step.body[0], step.body[1])}`, lang);
  }, [voiceOn, step, t, lang]);
  useEffect(() => {
    if (!open) return;
    titleRef.current?.focus();
    speak();
  }, [open, i, speak]);

  const next = useCallback(() => {
    if (i < steps.length - 1) setI(i + 1);
    else close();
  }, [i, close]);
  const back = useCallback(() => setI((n) => Math.max(0, n - 1)), []);

  // Keyboard.
  useEffect(() => {
    if (!open) return;
    const on = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") back();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [open, next, back, close]);

  // Voice commands.
  const handlers = useRef({ next, back, speak, close });
  useEffect(() => {
    handlers.current = { next, back, speak, close };
  }, [next, back, speak, close]);
  useEffect(() => {
    if (!open || !mic) return;
    const stop = listen(
      lang,
      (text, final) => {
        setHeard(text);
        if (!final) return;
        const c = command(text);
        if (c === "next") handlers.current.next();
        else if (c === "back") handlers.current.back();
        else if (c === "repeat") handlers.current.speak();
        else if (c === "stop") handlers.current.close();
      },
      () => setMic(false),
    );
    return stop;
  }, [open, mic, lang]);

  if (offer && !open)
    return (
      <div className="tr-offer" role="dialog" aria-label={t("Walkthrough", "सैर")}>
        <p>
          <b>{t("New here?", "पहली बार?")}</b> {t("I can show you around in one minute.", "एक मिनट में सब दिखा दूँ?")}
        </p>
        <div className="tr-offer-actions">
          <Button variant="quiet" onClick={() => setOffer(false)}>
            {t("Not now", "अभी नहीं")}
          </Button>
          <Button variant="leaf" onClick={begin}>
            {t("Show me around", "दिखाइए")}
          </Button>
        </div>
      </div>
    );

  if (!open) return null;

  const below = !rect || rect.top + rect.height / 2 < (typeof window !== "undefined" ? window.innerHeight / 2 : 400);
  const last = i === steps.length - 1;

  return (
    <div className={"tr-layer" + (reduce ? " still" : "")}>
      {rect ? (
        <div className="tr-hole" style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }} aria-hidden />
      ) : (
        <div className="tr-dim" aria-hidden />
      )}
      <div className={"tr-card " + (below ? "bottom" : "top")} role="dialog" aria-labelledby="tr-title" aria-describedby="tr-body">
        <div className="tr-top">
          <div className="tr-dots" aria-hidden>
            {steps.map((_, n) => (
              <i key={n} data-on={n === i} />
            ))}
          </div>
          <span className="sr-only">{t(`Step ${i + 1} of ${steps.length}`, `कदम ${i + 1} / ${steps.length}`)}</span>
          <button className="btn quiet icon" onClick={close} aria-label={t("Close walkthrough", "सैर बंद करें")}>
            <X />
          </button>
        </div>
        <h2 id="tr-title" ref={titleRef} tabIndex={-1} className="display">
          {t(step.title[0], step.title[1])}
        </h2>
        <p id="tr-body" aria-live="polite">
          {t(step.body[0], step.body[1])}
        </p>
        <div className="tr-tools">
          <button
            className="tr-tool"
            onClick={() => {
              if (voiceOn) hush();
              setVoiceOn(!voiceOn);
            }}
            aria-pressed={voiceOn}
          >
            {voiceOn ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
            {voiceOn ? t("Reading aloud", "पढ़कर सुना रहा") : t("Sound off", "आवाज़ बंद")}
          </button>
          <button className="tr-tool" onClick={speak} aria-label={t("Repeat", "दोबारा")}>
            <Repeat2 aria-hidden /> {t("Repeat", "दोबारा")}
          </button>
          {canListen() && (
            <button className={"tr-tool" + (mic ? " on" : "")} onClick={() => setMic(!mic)} aria-pressed={mic}>
              {mic ? <Mic aria-hidden /> : <MicOff aria-hidden />}
              {mic ? t("Listening: say next or back", "सुन रहा: आगे या पीछे बोलें") : t("Use my voice", "आवाज़ से चलाएँ")}
            </button>
          )}
        </div>
        {mic && heard && <p className="tr-heard">&ldquo;{heard}&rdquo;</p>}
        <div className="tr-nav">
          <Button variant="quiet" size="big" onClick={back} disabled={i === 0}>
            <ArrowLeft aria-hidden /> {t("Back", "पीछे")}
          </Button>
          {last ? (
            <Button
              size="big"
              onClick={() => {
                close();
                router.push("/record");
              }}
            >
              <Mic aria-hidden /> {t("Start cooking", "पकाना शुरू करें")}
            </Button>
          ) : (
            <Button variant="leaf" size="big" onClick={next}>
              {t("Next", "आगे")} <ArrowRight aria-hidden />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
