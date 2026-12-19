"use client";
import { BookIcon as BookOpen } from "@/components/ui/book-icon";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, CookingPot, Mic, Camera, MessageCircleQuestion, Timer, Refrigerator, AudioLines, NotebookPen } from "lucide-react";
import { useApp } from "@/lib/app";
import { samples } from "@/lib/seeds";
import { bi, type Bi } from "@/lib/model";
import { ButtonLink } from "@/components/ui/button";
import { BookCard } from "@/components/ui/book-card";
import { Stamp } from "@/components/ui/stamp";
import { Cover } from "@/components/ui/plate";
import { LandingFooter } from "./footer";
import { HeroPreview } from "./hero-preview";
import { ChiliIntro } from "./chili-intro";
import { serviceSessions } from "@/lib/session/link";

const spreadAmounts: Partial<Record<string, Bi>> = {
  "do kilo": bi("2 kg", "दो किलो"),
  "dedh litre": bi("1½ litres", "डेढ़ लीटर"),
  "jitni mithas chahiye": bi("To taste", "स्वादानुसार"),
  "chaar bade chammach": bi("4 tbsp", "चार बड़े चम्मच"),
  "aath-das": bi("8–10", "८–१०"),
  "mutthi bhar": bi("A handful", "एक मुट्ठी"),
};

/** Fade sections in as they scroll into view. Nothing moves under reduced motion. */
function Reveal({ children, className = "", as: Tag = "section", id }: { children: ReactNode; className?: string; as?: "section" | "div"; id?: string }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) {
      el.dataset.shown = "true";
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          el.dataset.shown = "true";
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -12% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <Tag ref={ref as never} id={id} className={"lp-reveal " + className}>
      {children}
    </Tag>
  );
}

export function Landing() {
  const { t, b, lang, ready, user } = useApp();
  const [guest, setGuest] = useState(() => {
    try {
      return typeof window !== "undefined" && sessionStorage.getItem("svaad.guest") === "1";
    } catch {
      return false;
    }
  });
  const [replayToken, setReplayToken] = useState(0);
  const halwa = samples.find((book) => book.id === "savitri-gajar-halwa")!;

  const picks = samples.filter((book) => book.collections.includes("winter"));
  const steps = halwa.ledger.steps;
  const [index, setIndex] = useState(0);
  const last = index === steps.length - 1;

  const [cooking, setCooking] = useState(false);

  const how = [
    {
      icon: Mic,
      title: t("Cook and talk", "पकाते हुए बोलें"),
      body: t("Speak in Hindi, Hinglish or English while you cook. No typing needed.", "पकाते हुए हिन्दी, हिंग्लिश या अंग्रेज़ी में बोलें। कुछ लिखना नहीं पड़ेगा।"),
      example: (
        <div className="lp-frag-voice">
          <AudioLines aria-hidden />
          <span>“{t("Do kilo laal gajar…", "दो किलो लाल गाजर…")}”</span>
        </div>
      ),
    },
    {
      icon: MessageCircleQuestion,
      title: t("Answer a few questions", "कुछ सवालों के जवाब दें"),
      body: t("When Savitri says “this much milk”, Svaad asks how much.", "सावित्री कहती हैं “इतना दूध”, तो स्वाद पूछता है कितना।"),
      example: (
        <div className="lp-dialogue">
          <span className="lp-bubble svaad">{t("Kitna doodh, ji?", "कितना दूध जी?")}</span>
          <span className="lp-bubble cook">{t("A litre and a half.", "डेढ़ लीटर।")}</span>
        </div>
      ),
    },
    {
      icon: Camera,
      title: t("Show the pan", "कड़ाही दिखाएँ"),
      body: t("With your permission, Svaad saves a photo of the moment the halwa is ready.", "आपकी इजाज़त से स्वाद हलवा तैयार होने की तस्वीर सही कदम के साथ रखता है।"),
      example: (
        <div className="lp-pan">
          <Cover art={halwa.art} alt="" sizes="260px" />
          <Stamp p="seen" />
        </div>
      ),
    },
    {
      icon: BookOpen,
      title: t("Get your recipe book", "अपनी किताब पाएँ"),
      body: t("Keep the Hindi and English book, share it with family or sell it in the market.", "हिन्दी और अंग्रेज़ी की किताब अपने पास रखें, परिवार को भेजें या बाज़ार में बेचें।"),
      example: (
        <a className="lp-how-book" href="#sample-book">
          <BookOpen aria-hidden />
          <span><span lang="hi">गाजर का हलवा</span><br /><span lang="en">Gajar halwa</span></span>
          <ArrowRight size={18} aria-hidden />
        </a>
      ),
    },
  ];

  const faq = [
    {
      q: t("Who can see the recipe?", "रेसिपी कौन देख सकता है?"),
      a: t("The cook chooses whether to keep the book private, share a link with family or list it in the market. Svaad asks permission before using the camera.", "किताब निजी रखें, परिवार को लिंक भेजें या बाज़ार में डालें। फ़ैसला रसोइये का है। कैमरा इस्तेमाल करने से पहले स्वाद इजाज़त माँगता है।"),
    },
    {
      q: t("How does Svaad use AWS?", "स्वाद AWS का इस्तेमाल कैसे करता है?"),
      a: t("In live sessions, Svaad uses Amazon Bedrock to work out what to ask next and turn the conversation into recipe steps. The preview above is scripted so you can try it without sharing audio.", "लाइव सत्र में स्वाद Amazon Bedrock की मदद से अगला सवाल चुनता है और बातचीत को रेसिपी के कदमों में बदलता है। ऊपर का नमूना पहले से लिखा है ताकि आप बिना आवाज़ साझा किए इसे देख सकें।"),
    },
    {
      q: t("Can Svaad learn the size of my katori?", "क्या स्वाद मेरी कटोरी का माप याद रख सकता है?"),
      a: t(
        "In a live account, open your profile and measure your bowl on camera. You can review and delete what Svaad remembers there.",
        "लाइव खाते में अपनी प्रोफ़ाइल खोलकर कैमरे से कटोरी नापें। वहीं आप स्वाद की याद रखी हुई बातें देख और हटा सकते हैं।",
      ),
    },
    {
      q: t("What if she does not know exact measurements?", "अगर उन्हें सही माप नहीं पता हो तो?"),
      a: t(
        "That is normal. Svaad keeps her words, like “to taste” or “a handful”, and marks them as her estimate. If a quantity looks unusual, the cook can confirm or correct it before publishing.",
        "यह आम बात है। स्वाद उनके शब्द रखता है, जैसे “अंदाज़ से” या “एक मुट्ठी”, और उन्हें अंदाज़ लिखता है। अटपटी मात्रा दिखे तो वे छापने से पहले उसे जाँच या बदल सकती हैं।",
      ),
    },
    {
      q: t("Can I record for my grandmother?", "क्या मैं अपनी दादी के लिए रिकॉर्ड कर सकता हूँ?"),
      a: t(
        "Yes. Choose \"I'm recording for an elder\" when you sign up. Her name goes on the book, and she decides what is shared.",
        "हाँ। साइन अप करते समय \"किसी बड़े के लिए रिकॉर्ड कर रहे हैं\" चुनें। किताब पर उनका नाम जाता है, और क्या बाँटना है यह वे तय करती हैं।",
      ),
    },
    {
      q: t("How does selling work?", "बेचना कैसे होता है?"),
      a: t(
        "She sets a price when she publishes. Each sale pays her 80%. In this demo, purchases are practice transactions and no money moves.",
        "छापते समय वे दाम तय करती हैं। हर बिक्री का 80% उन्हें मिलता है। इस डेमो में खरीदारी अभ्यास के लिए है, असली पैसा नहीं लगता।",
      ),
    },
    {
      q: t("What does a buyer get?", "खरीदने वाले को क्या मिलता है?"),
      a: t(
        "The full book includes a voice guide, timers and ingredient swaps. Ask a question by voice or camera, or flag an unclear step so the cook can improve the book.",
        "पूरी किताब के साथ वॉइस गाइड, टाइमर और सामग्री के विकल्प मिलते हैं। बोलकर या कैमरे से पूछें। कोई कदम समझ न आए तो रसोइये को बताएँ ताकि वे किताब सुधार सकें।",
      ),
    },
  ];

  return (
    <div className="lp">
      <ChiliIntro replayToken={replayToken} />
      {ready && !user && !guest && (
        <aside className="lp-welcome">
          <span>{t("Sign in to save your recipes and pick up where you left off.", "अपनी रेसिपी सहेजने और वहीं से आगे बढ़ने के लिए लॉग इन करें।")}</span>
          <Link className="lp-link" href="/auth">{t("Sign in", "लॉग इन")}</Link>
          <button type="button" className="lp-link" onClick={() => {
            setGuest(true);
            try { sessionStorage.setItem("svaad.guest", "1"); } catch { /* Keep this visit in memory. */ }
          }}>{t("Continue as guest", "बिना लॉग इन जारी रखें")}</button>
        </aside>
      )}
      {/* Hero */}
      <section className="lp-hero">
        <div className="lp-hero-copy">
          <p className="lp-kicker">{t("Winter with your loved ones", "अपनों के साथ सर्दियाँ")}</p>
          <h1 className="display lp-title">
            {lang === "hi" ? (
              <>
                अपनों की <em>सर्दियों की रेसिपी</em> उन्हीं के शब्दों में सहेजें।
              </>
            ) : (
              <>
                Save your loved ones’ <em>winter recipes</em> in their words.
              </>
            )}
          </h1>
          <p className="lede">
            {t(
              "This winter, make gajar halwa with someone you love. They speak in Hindi, Hinglish or English. Svaad asks about missing measures and writes a recipe book in Hindi and English.",
              "इस सर्दी अपनों के साथ गाजर का हलवा बनाइए। वे हिन्दी, हिंग्लिश या अंग्रेज़ी में बोलें। स्वाद छूटे हुए माप पूछकर हिन्दी और अंग्रेज़ी में किताब बना देता है।",
            )}
          </p>
          <div className="lp-ctas">
            <ButtonLink href="/record" size="big">
              <Mic aria-hidden />
              {serviceSessions ? t("Record a recipe", "रिकॉर्ड करना शुरू करें") : t("Try a sample session", "नमूना सत्र देखें")}
            </ButtonLink>
            <ButtonLink href="#sample-book" variant="secondary" size="big">
              <BookOpen aria-hidden />
              {t("See the halwa recipe", "हलवे की विधि देखें")}
            </ButtonLink>
          </div>
          <p className="lp-small">
            {!serviceSessions && t("Sample only. No microphone or camera needed. ", "नमूने के लिए माइक या कैमरा ज़रूरी नहीं। ")}
            {ready && !user && (
              <>
                <Link href="/auth?mode=signup" className="lp-link">
                  {t("Create an account", "खाता बनाएँ")}
                </Link>
                {" · "}
              </>
            )}
            <button
              type="button"
              className="lp-link lp-replay-intro"
              onClick={() => setReplayToken((n) => n + 1)}
            >
              {t("Replay intro", "इंट्रो फिर देखें")}
            </button>
          </p>
        </div>
        <div className="lp-hero-visual">
          <HeroPreview />
        </div>
      </section>

      <nav className="lp-discover" aria-label={t("Explore Svaad", "स्वाद को जानें")}>
        {[
          { href: "/fridge", icon: Refrigerator, title: t("What can I make?", "क्या बना सकते हैं?"), note: t("Find recipes with what you have", "घर के सामान से रेसिपी खोजें") },
          { href: `/understood/${samples[0].id}`, icon: NotebookPen, title: t("See what Svaad heard", "देखें स्वाद ने क्या सुना"), note: t("Trace a measure back to the cook", "जानें हर माप कहाँ से आया") },
          { href: `/guide/${samples[0].id}`, icon: AudioLines, title: t("Cook along", "साथ में पकाएँ"), note: t("Try Leela’s dal with a voice guide", "आवाज़ के साथ लीला की दाल बनाएँ") },
        ].map(({ href, icon: Icon, title, note }) => (
          <Link key={href} href={href} prefetch={false}>
            <Icon aria-hidden /><span><strong>{title}</strong><small>{note}</small></span><ArrowRight aria-hidden size={18} />
          </Link>
        ))}
      </nav>

      <Reveal id="how" className="lp-band lp-process">
        <p className="lp-kicker">{t("How it works", "यह कैसे काम करता है")}</p>
        <h2 className="display h2 lp-narrow">
          {t("From the stove to the page in one cooking session", "एक बार पकाने में चूल्हे से पन्ने तक")}
        </h2>
        <ol className="lp-how">
          {how.map(({ icon: Icon, title, body, example }, n) => (
            <li className="lp-how-item" key={n}>
              <div className="lp-how-top">
                <span>{t(`Step ${n + 1}`, `कदम ${n + 1}`)}</span>
                <Icon aria-hidden />
              </div>
              <h3 className="display">{title}</h3>
              <p className="muted">{body}</p>
              {example}
            </li>
          ))}
        </ol>
      </Reveal>

      {/* Book spread */}
      <Reveal id="sample-book" className="lp-band lp-bookband">
        <div className="lp-head">
          <h2 className="display h2">{t("The recipe book", "रेसिपी की किताब")}</h2>
          <Link href={`/market/${halwa.id}`} className="lp-link lp-more">
            {t("View Savitri’s listing", "सावित्री की किताब बाज़ार में देखें")} <ArrowRight size={18} aria-hidden />
          </Link>
        </div>
        <div className="lp-spread">
          <div className="lp-page left">
            <h3 className="display lp-page-title">{b(halwa.ledger.dish.name)}</h3>
            <p className="lp-translation" lang={lang === "hi" ? "en" : "hi"}>
              {lang === "hi" ? halwa.ledger.dish.name.en : halwa.ledger.dish.name.hi}
            </p>
            <div className="lp-page-art">
              <Cover art={halwa.art} alt="" sizes="(max-width: 760px) 90vw, 500px" />
            </div>
            <p className="lp-page-story">“{b(halwa.ledger.story)}”</p>
          </div>
          <div className="lp-page right" id="cook-along">
            <div className="lp-modes" role="group" aria-label={t("Recipe view", "रेसिपी देखें")}>
              <button aria-pressed={!cooking} onClick={() => setCooking(false)}>
                <BookOpen aria-hidden width={19} height={19} /> {t("Ingredients", "सामग्री")}
              </button>
              <button aria-pressed={cooking} onClick={() => setCooking(true)}>
                <CookingPot aria-hidden size={19} /> {t("Cook along", "साथ में पकाएँ")}
              </button>
            </div>
            {cooking ? (
              <div className="lp-guide">
                <div className="lp-guide-steps" aria-live="polite" aria-atomic="true">
                  {steps.map((step, stepIndex) => (
                    <div key={step.id} aria-hidden={index !== stepIndex}>
                      <div className="lp-guide-top">
                        <span>{t(`Step ${stepIndex + 1} of ${steps.length}`, `कदम ${stepIndex + 1} / ${steps.length}`)}</span>
                        {step.durationSec && <span className="lp-timer"><Timer size={16} /> {step.durationProvenance === "estimated" && "≈ "}{step.durationSec / 60} {t("min", "मिनट")}</span>}
                      </div>
                      <p className="lp-guide-step display">{b(step.action)}</p>
                      {step.sensoryCues.map((cue) => <p key={cue.en} className="lp-guide-cue">{b(cue)}</p>)}
                    </div>
                  ))}
                </div>
                <div className="lp-guide-progress">
                  <i style={{ width: `${100 * (index + 1) / steps.length}%` }} />
                </div>
                <div className="lp-guide-actions">
                  <button className="lp-guide-btn" disabled={!index} onClick={() => setIndex(index - 1)}>
                    <ArrowLeft size={18} /> {t("Back", "पीछे")}
                  </button>
                  <button className="lp-guide-btn primary" onClick={() => setIndex(last ? 0 : index + 1)}>
                    <span className="lp-guide-next-label">
                      <span aria-hidden={last}>{t("Next", "आगे")}</span>
                      <span aria-hidden={!last}>{t("Start again", "फिर शुरू करें")}</span>
                    </span>
                    <ArrowRight size={18} aria-hidden />
                  </button>
                </div>
              </div>
            ) : (
              <>
                <ul className="lp-page-list">
                  {halwa.ledger.ingredients.slice(0, 6).map((ingredient) => (
                    <li key={ingredient.id}>
                      <span className="lp-page-ingredient">
                        <b>{b(ingredient.name)}</b>
                      </span>
                      <span className="lp-page-q">
                        <em>{b(spreadAmounts[ingredient.quantity.text])}</em>
                        <Stamp p={ingredient.quantity.provenance} />
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="lp-page-note">{t("Svaad keeps Savitri’s own measures, from a litre and a half of milk to a handful of nuts.", "स्वाद सावित्री के बताए माप रखता है, चाहे डेढ़ लीटर दूध हो या मुट्ठी भर मेवे।")}</p>
              </>
            )}
          </div>
        </div>
      </Reveal>

      {/* Market */}
      <Reveal className="lp-band">
        <div className="lp-head">
          <h2 className="display h2">{t("Winter recipe books", "सर्दियों की रेसिपी किताबें")}</h2>
          <Link href="/market" className="lp-link lp-more">
            {t("Browse the market", "बाज़ार देखें")} <ArrowRight aria-hidden size={18} />
          </Link>
        </div>
        <div className="lp-cards">
          {picks.map((bk) => (
            <BookCard preview key={bk.id} book={bk} />
          ))}
        </div>
      </Reveal>

      {/* FAQ */}
      <Reveal className="lp-band lp-faq">
        <div>
          <h2 className="display h2">{t("Questions families ask", "परिवार जो पूछते हैं")}</h2>
          <ButtonLink href="/record">
            <Mic aria-hidden />
            {serviceSessions ? t("Record a recipe", "रिकॉर्ड करना शुरू करें") : t("Try a sample session", "नमूना सत्र देखें")}
          </ButtonLink>
        </div>
        <div>
          {faq.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p className="muted">{f.a}</p>
            </details>
          ))}
        </div>
      </Reveal>

      <LandingFooter sampleId={samples[0].id} />
    </div>
  );
}
