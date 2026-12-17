"use client";
import { BookIcon as BookOpen } from "@/components/ui/book-icon";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import {
  ArrowRight,
  Camera,
  CookingPot,
  HandCoins,
  KeyRound,
  Lock,
  Mic,
  MessageCircleQuestion,
  Repeat2,
  Scale,
  Timer,
  Share2,
} from "lucide-react";
import { useApp } from "@/lib/app";
import { cooks, samples } from "@/lib/seeds";
import { pick, quantityText } from "@/lib/model";
import { ButtonLink } from "@/components/ui/button";
import { BookCard } from "@/components/ui/book-card";
import { Stamp } from "@/components/ui/stamp";
import { Cover } from "@/components/ui/plate";
import { BrandMark } from "@/components/shell/brand";
import { HeroPreview } from "./hero-preview";
import { serviceSessions } from "@/lib/session/link";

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
  const { t, b, lang } = useApp();
  const dal = samples[0];
  const picks = [samples[0], samples[1], samples[2]];
  const step = dal.ledger.steps[2];

  const how = [
    {
      icon: Mic,
      title: t("Cook and talk", "वे पकाती हैं और बोलती हैं"),
      body: t(
        "Hindi, Hinglish or English, the way she always talks in the kitchen. Nothing to type, nothing to hold.",
        "हिन्दी, हिंग्लिश या अंग्रेज़ी, जैसे वे रसोई में हमेशा बोलती हैं। न कुछ टाइप करना, न कुछ पकड़ना।",
      ),
    },
    {
      icon: MessageCircleQuestion,
      title: t("Answer a few questions", "Svaad सिर्फ़ वही पूछता है जो छूटा"),
      body: t(
        "When she says \"itna\", Svaad asks how much. When she has already said it, Svaad does not ask again.",
        "जब वे \"इतना\" कहती हैं, Svaad पूछता है कितना। जो वे बता चुकी हैं, वह दोबारा नहीं पूछता।",
      ),
    },
    {
      icon: Camera,
      title: t("Show the pan", "कैमरा, जब रंग-रूप मायने रखे"),
      body: t(
        "\"Ek baari camera mein dikha dijiye.\" The colour of a tadka becomes a photo on the right page.",
        "\"एक बारी कैमरे में दिखा दीजिए।\" तड़के का रंग सही पन्ने पर फ़ोटो बन जाता है।",
      ),
    },
    {
      icon: BookOpen,
      title: t("Get your recipe book", "दो भाषाओं की किताब तैयार"),
      body: t(
        "Hindi and English on the same page, with her photos, her words and her tips. Keep it, share it or sell it.",
        "एक ही पन्ने पर हिन्दी और अंग्रेज़ी, उनकी फ़ोटो, उनके शब्द और उनके नुस्खे। रखें, बाँटें या बेचें।",
      ),
    },
  ];

  const trust = [
    {
      icon: KeyRound,
      title: t("The recipe stays hers", "रेसिपी उन्हीं की रहती है"),
      body: t("Her name goes on the cover, or no name at all if she prefers.", "किताब पर उनका नाम, या कोई नाम नहीं, जैसा वे चाहें।"),
    },
    {
      icon: Lock,
      title: t("She decides who sees it", "कौन देखे, यह वे तय करती हैं"),
      body: t("Private, a link for the family, or the public market. She can change it later.", "निजी, परिवार के लिए लिंक, या बाज़ार में सबके लिए। बाद में बदल भी सकती हैं।"),
    },
    {
      icon: HandCoins,
      title: t("80% of every sale is hers", "हर बिक्री का 80% उनका"),
      body: t("She sets the price. Free is a price too.", "दाम वे तय करती हैं। मुफ़्त भी एक दाम है।"),
    },
    {
      icon: Scale,
      title: t("No invented measures", "कोई मनगढ़ंत माप नहीं"),
      body: t(
        "Every amount is marked as said, seen on camera, her andaaz, or still missing.",
        "हर मात्रा पर लिखा होता है: बताया, कैमरे में देखा, उनका अंदाज़, या अभी बाकी।",
      ),
    },
    {
      icon: Camera,
      title: t("Camera only when she allows", "कैमरा सिर्फ़ उनकी इजाज़त से"),
      body: t("Svaad asks first. She can say no and keep cooking.", "Svaad पहले पूछता है। वे मना करके पकाती रह सकती हैं।"),
    },
  ];

  const faq = [
    {
      q: t("Does she need to type anything?", "क्या उन्हें कुछ टाइप करना होगा?"),
      a: t(
        "No. She talks while she cooks. Someone in the family can help with sign-in once, and the rest is voice.",
        "नहीं। वे पकाते हुए बोलती हैं। परिवार का कोई एक बार लॉग इन में मदद कर दे, बाकी सब आवाज़ से होता है।",
      ),
    },
    {
      q: t("What if she does not know exact measurements?", "अगर उन्हें सही माप नहीं पता हो तो?"),
      a: t(
        "That is normal. Svaad keeps her words, like \"andaaz se\" or \"ek mutthi\", and marks them as her estimate. It never makes up a number.",
        "यह आम बात है। Svaad उनके शब्द रखता है, जैसे \"अंदाज़ से\" या \"एक मुट्ठी\", और उन्हें अंदाज़ लिखता है। कोई संख्या अपने से नहीं गढ़ता।",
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
        "The full book and a voice guide that walks them through her method step by step, with timers, and answers doubts by voice or camera.",
        "पूरी किताब, और एक आवाज़ वाला गाइड जो उनकी विधि कदम-दर-कदम सिखाता है, टाइमर के साथ, और आवाज़ या कैमरे से शंका दूर करता है।",
      ),
    },
  ];

  return (
    <div className="lp">
      {/* Hero */}
      <section className="lp-hero">
        <div className="lp-hero-copy">
          <p className="lp-kicker">{t("For the recipes nobody wrote down", "उन विधियों के लिए जो कभी लिखी नहीं गईं")}</p>
          <h1 className="display lp-title">
            {lang === "hi" ? (
              <>
                उनकी रसोई, <em>उनकी आवाज़</em> में एक किताब।
              </>
            ) : (
              <>
                Her kitchen, <em>in her voice,</em> becomes a book.
              </>
            )}
          </h1>
          <p className="lede">
            {t(
              "Dadi cooks and talks the way she always has. Svaad listens, asks only what is missing, and turns her recipe into a bilingual book she can keep, share or sell.",
              "दादी वैसे ही पकाती और बोलती हैं जैसे हमेशा। Svaad सुनता है, सिर्फ़ छूटी बातें पूछता है, और उनकी विधि को दो भाषाओं की किताब बना देता है, जिसे वे रखें, बाँटें या बेचें।",
            )}
          </p>
          <div className="lp-ctas">
            <ButtonLink href="/record" size="big">
              <Mic aria-hidden />
              {serviceSessions ? t("Record a recipe", "रिकॉर्ड करना शुरू करें") : t("Try a sample session", "रिकॉर्ड करना शुरू करें")}
            </ButtonLink>
            <ButtonLink href={`/book/${dal.id}`} variant="secondary" size="big">
              <BookOpen aria-hidden />
              {t("Explore a sample book", "नमूना किताब देखें")}
            </ButtonLink>
          </div>
          <p className="lp-small">
            {serviceSessions ? t("No sign-up needed to explore. ", "आज़माने के लिए साइन अप ज़रूरी नहीं। ") : t("A scripted sample; no microphone or camera needed. ", "आज़माने के लिए साइन अप ज़रूरी नहीं। ")}
            <Link href="/auth?mode=signup" className="lp-link">
              {t("Create an account", "खाता बनाएँ")}
            </Link>
          </p>
        </div>
        <div className="lp-hero-visual">
          <HeroPreview />
        </div>
      </section>

      {/* How it works */}
      <Reveal className="lp-band" id="how">
        <p className="lp-kicker">{t("How it works", "यह कैसे काम करता है")}</p>
        <h2 className="display h2 lp-narrow">{t("From the stove to the page in one cooking session", "एक बार पकाने में चूल्हे से पन्ने तक")}</h2>
        <ol className="lp-how">
          {how.map(({ icon: Icon, title, body }, n) => (
            <li key={n} className="lp-how-item">
              <div className="lp-how-top">
                <span className="lp-how-n">{t(`Step ${n + 1}`, `कदम ${n + 1}`)}</span>
                <Icon aria-hidden className="lp-how-icon" />
              </div>
              <h3 className="h3 display">{title}</h3>
              <p className="muted">{body}</p>
              <div className="lp-frag" aria-hidden>
                {n === 0 && (
                  <div className="lp-frag-voice">
                    <span className="lp-bars">
                      {Array.from({ length: 14 }, (_, k) => (
                        <i key={k} style={{ animationDelay: `${(k % 7) * 90}ms` }} />
                      ))}
                    </span>
                    <span>&ldquo;Ek katori arhar dal…&rdquo;</span>
                  </div>
                )}
                {n === 1 && (
                  <div className="lp-frag-ask">
                    <p className="lp-bubble cook">Itna ghee daalo</p>
                    <p className="lp-bubble svaad">Itna matlab kitna ji?</p>
                  </div>
                )}
                {n === 2 && (
                  <div className="lp-frag-cam">
                    <div className="lp-frag-viewfinder">
                      <Cover art="plate:dal" alt="" />
                    </div>
                    <Stamp p="seen" />
                  </div>
                )}
                {n === 3 && (
                  <div className="lp-frag-book">
                    <Image src="/art/book-mark.png" alt="" width={56} height={56} />
                    <span><span className="hindi">दाल तड़का</span><br /><span className="display">Dal tadka</span></span>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      </Reveal>

      {/* Book spread */}
      <Reveal className="lp-band lp-bookband">
        <div className="lp-book-copy">
          <p className="lp-kicker">{t("The book", "किताब")}</p>
          <h2 className="display h2">{t("Hindi and English on the same page", "एक ही पन्ने पर हिन्दी और अंग्रेज़ी")}</h2>
          <p className="lede">
            {t(
              "Every amount shows where it came from. Her words stay next to the measure, so \"ek katori\" still sounds like her.",
              "हर मात्रा बताती है कि वह कहाँ से आई। उनके शब्द माप के साथ रहते हैं, ताकि \"एक कटोरी\" उन्हीं की आवाज़ में लगे।",
            )}
          </p>
          <ButtonLink href={`/book/${dal.id}`} variant="secondary">
            {t("Open Leela's book", "लीला की किताब खोलें")} <ArrowRight aria-hidden />
          </ButtonLink>
        </div>
        <div className="lp-spread" aria-label={t("A page spread from a sample book", "एक नमूना किताब के दो पन्ने")}>
          <div className="lp-page left">
            <p className="lp-page-kicker hindi">{pick(dal.cookName, "hi")} की रसोई से</p>
            <h3 className="hindi lp-page-title">{dal.ledger.dish.name.hi}</h3>
            <div className="lp-page-art">
              <Cover art={dal.art} alt="" sizes="260px" />
            </div>
            <p className="hindi lp-page-story">{dal.ledger.story?.hi}</p>
          </div>
          <div className="lp-page right">
            <p className="lp-page-kicker">{t("Ingredients", "सामग्री")}</p>
            <ul className="lp-page-list">
              {dal.ledger.ingredients.slice(0, 6).map((i) => {
                const q = quantityText(i.quantity);
                return (
                  <li key={i.id}>
                    <span className="lp-page-ingredient">
                      <b>{i.name.en}</b> <span className="hindi faint">{i.name.hi}</span>
                    </span>
                    <span className="lp-page-q">
                      <em>{q.words}</em>
                      <Stamp p={i.quantity.provenance} />
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="lp-page-cue">
              <span className="display">{step.sensoryCues[0]?.en}</span>
              <span className="hindi">{step.sensoryCues[0]?.hi}</span>
            </p>
          </div>
        </div>
      </Reveal>

      {/* For dadis and nanis */}
      <Reveal className="lp-band lp-elders">
        <div className="lp-elders-art">
          <Image src="/art/leela.webp" alt={t("An engraved portrait of Leela, a sample cook", "लीला का चित्र, एक नमूना रसोइया")} width={640} height={960} sizes="(max-width: 900px) 70vw, 380px" />
        </div>
        <div className="lp-elders-copy">
          <p className="lp-kicker">{t("For dadis and nanis", "दादियों और नानियों के लिए")}</p>
          <h2 className="display h2">{t("Fifty years of cooking deserves her name on the cover", "पचास साल की रसोई पर उनका नाम होना चाहिए")}</h2>
          <p className="lede">
            {t(
              "She knows the dal is ready by the sound of the cumin. Svaad keeps that, in her words, for the grandchildren in Pune and in Toronto, and for anyone who wants to learn it.",
              "वे जीरे की आवाज़ से जान लेती हैं कि दाल तैयार है। Svaad उसे उनके ही शब्दों में संभालता है, पुणे और टोरंटो के पोते-पोतियों के लिए, और हर उस इंसान के लिए जो सीखना चाहे।",
            )}
          </p>
          <ul className="lp-points">
            <li>
              <BookOpen aria-hidden />
              {t("Recognised: a printed book with her name and story", "पहचान: उनके नाम और कहानी वाली छपी किताब")}
            </li>
            <li>
              <HandCoins aria-hidden />
              {t("Earning: she sets the price and keeps 80% of each sale", "कमाई: दाम वे तय करें, हर बिक्री का 80% उनका")}
            </li>
            <li>
              <CookingPot aria-hidden />
              {t("Remembered: people mark when they have cooked her recipe", "याद: लोग बताते हैं कि उन्होंने उनकी विधि बनाई")}
            </li>
          </ul>
        </div>
      </Reveal>

      {/* Market */}
      <Reveal className="lp-band">
        <div className="lp-head">
          <div>
            <p className="lp-kicker">{t("The market", "बाज़ार")}</p>
            <h2 className="display h2">{t("Recipes from other family kitchens", "दूसरे घरों की रसोई से विधियाँ")}</h2>
          </div>
          <Link href="/market" className="lp-link lp-more">
            {t("Browse the market", "बाज़ार देखें")} <ArrowRight aria-hidden size={18} />
          </Link>
        </div>
        <div className="lp-cards">
          {picks.map((bk) => (
            <BookCard key={bk.id} book={bk} />
          ))}
        </div>
      </Reveal>

      {/* Cook along */}
      <Reveal className="lp-band lp-guideband">
        <div className="lp-guide-copy">
          <p className="lp-kicker">{t("Cook along", "साथ में पकाएँ")}</p>
          <h2 className="display h2">{t("Both hands in the dough, her voice in the room", "दोनों हाथ आटे में, उनकी आवाज़ रसोई में")}</h2>
          <p className="lede">
            {t(
              "Buyers cook with a voice guide that teaches her exact method. Say \"aage\" for the next step, \"dobara\" to hear it again, or show the pan and ask.",
              "खरीदने वाले एक आवाज़ वाले गाइड के साथ पकाते हैं जो उनकी असली विधि सिखाता है। अगले कदम के लिए \"आगे\" कहें, दोबारा सुनने के लिए \"दोबारा\", या कड़ाही दिखाकर पूछें।",
            )}
          </p>
        </div>
        <div className="lp-guide" aria-hidden>
          <div className="lp-guide-top">
            <span>{t("Step 3 of 4", "कदम 3 / 4")}</span>
            <span className="lp-timer">
              <Timer size={16} /> 0:52
            </span>
          </div>
          <p className="lp-guide-step display">{b(step.action)}</p>
          <p className="lp-guide-cue">{b(step.sensoryCues[0])}</p>
          <div className="lp-guide-progress">
            <i style={{ width: "62%" }} />
          </div>
          <div className="lp-guide-actions">
            <span className="lp-guide-btn">
              <Repeat2 size={18} /> {t("Repeat", "दोबारा")}
            </span>
            <span className="lp-guide-btn">
              <Camera size={18} /> {t("Show and ask", "दिखाकर पूछें")}
            </span>
            <span className="lp-guide-btn primary">
              {t("Next", "आगे")} <ArrowRight size={18} />
            </span>
          </div>
          <p className="lp-guide-say">
            <Mic size={16} /> {t("Say \"aage\" or \"dobara\"", "\"आगे\" या \"दोबारा\" कहें")}
          </p>
        </div>
      </Reveal>

      {/* Trust */}
      <Reveal className="lp-band">
        <p className="lp-kicker">{t("Her recipe, her rules", "उनकी रेसिपी, उनके नियम")}</p>
        <h2 className="display h2 lp-narrow">{t("What Svaad promises the cook", "Svaad का रसोइया से वादा")}</h2>
        <ul className="lp-trust">
          {trust.map(({ icon: Icon, title, body }) => (
            <li key={title}>
              <Icon aria-hidden />
              <div>
                <h3>{title}</h3>
                <p className="muted">{body}</p>
              </div>
            </li>
          ))}
        </ul>
      </Reveal>

      {/* Quotes */}
      <Reveal className="lp-band lp-quotes">
        <div className="lp-quotes-head">
          <h2 className="display h2">{t("From our sample kitchens", "हमारी नमूना रसोइयों से")}</h2>
          <p className="muted">{t("These fictional cooks and their stories show what a Svaad book can hold.", "ये काल्पनिक रसोइये और उनकी कहानियाँ दिखाती हैं कि Svaad की किताब में क्या सहेजा जा सकता है।")}</p>
        </div>
        <div className="lp-quote-grid">
          {cooks.slice(0, 3).map((c) => (
            <figure key={c.id} className="lp-quote">
              <blockquote className="display">&ldquo;{b(c.quote)}&rdquo;</blockquote>
              <figcaption>
                <b>{b(c.name)}</b> · {b(c.place)}
              </figcaption>
            </figure>
          ))}
        </div>
      </Reveal>

      {/* FAQ */}
      <Reveal className="lp-band lp-faq">
        <h2 className="display h2">{t("Questions families ask", "परिवार जो पूछते हैं")}</h2>
        <div>
          {faq.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p className="muted">{f.a}</p>
            </details>
          ))}
        </div>
      </Reveal>

      {/* Final CTA */}
      <Reveal className="lp-final">
        <div className="lp-final-inner">
          <h2 className="display h2">{t("Put the pot on. Svaad is listening.", "चूल्हा जलाइए। Svaad सुन रहा है।")}</h2>
          <p>{t("Record one recipe today. The book is ready when the dal is.", "आज एक विधि रिकॉर्ड करें। दाल बनते ही किताब तैयार।")}</p>
          <div className="lp-ctas">
            <ButtonLink href="/record" size="big">
              <Mic aria-hidden />
              {serviceSessions ? t("Record a recipe", "रिकॉर्ड करना शुरू करें") : t("Try a sample session", "रिकॉर्ड करना शुरू करें")}
            </ButtonLink>
            <ButtonLink href="/auth?mode=signup" variant="secondary" size="big">
              <Share2 aria-hidden />
              {t("Create an account", "खाता बनाएँ")}
            </ButtonLink>
          </div>
        </div>
      </Reveal>

      <footer className="lp-foot">
        <div className="lp-foot-brand">
          <BrandMark />
          <span className="display">
            Svaad<i>.ai</i>
          </span>
        </div>
        <p>
          {t(
            "Illustrations are original artwork made for this project. Sample cooks, stories and recipes are fictional. Purchases in the demo are practice transactions.",
            "चित्र इस प्रोजेक्ट के लिए बनाई गई मौलिक कला हैं। नमूना रसोइये, कहानियाँ और विधियाँ काल्पनिक हैं। डेमो में खरीदारी सिर्फ़ अभ्यास है।",
          )}
        </p>
        <p>{t("Built for WeMakeDevs x AWS WinterHacks.", "WeMakeDevs x AWS WinterHacks के लिए बनाया गया।")}</p>
      </footer>
    </div>
  );
}
