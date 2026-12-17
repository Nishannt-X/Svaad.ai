"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useKitchen } from "@/lib/kitchen-context";
import { Art, Wave } from "./common";
import { seeds } from "@/lib/recipes";
export function StudioPreview() {
  const { t } = useKitchen(),
    [frame, setFrame] = useState(0),
    [play, setPlay] = useState(true);
  useEffect(() => {
    if (!play || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setFrame((f) => (f + 1) % 3), 4200);
    return () => clearInterval(id);
  }, [play]);
  const lines = [
    t("One cup of dal. My old brass cup.", "एक कप दाल। मेरा पुराना पीतल का कप।"),
    t("Listen for the cumin to crackle.", "जीरा चटकने की आवाज़ सुनो।"),
    t("Then pour the tadka over the dal.", "फिर दाल के ऊपर तड़का डालो।"),
  ];
  return (
    <div className="studio-preview">
      <div className="preview-top">
        <span>
          <i className="dot" /> {t("Inside the kitchen", "रसोई के अंदर")}
        </span>
        <button
          aria-label={
            play
              ? t("Pause preview", "नमूना रोकें")
              : t("Play preview", "नमूना चलाएँ")
          }
          onClick={() => setPlay(!play)}
        >
          {play ? "Ⅱ" : "▷"}
        </button>
      </div>
      <Art r={seeds[0]} priority />
      <div className="preview-caption" key={frame}>
        <small>{t("Leela · sample session", "लीला · नमूना सत्र")}</small>
        <h2>“{lines[frame]}”</h2>
        <Wave />
      </div>
      <div className="preview-entry">
        <small>{t("Recipe ledger", "रेसिपी नोट्स")}</small>
        <span>
          {
            [
              t("Arhar dal · 1 cup", "अरहर दाल · १ कप"),
              t("Cumin · crackling", "जीरा · चटकता हुआ"),
              t("Step 3 · pour tadka", "चरण ३ · तड़का डालें"),
            ][frame]
          }
        </span>
      </div>
    </div>
  );
}
export function Story() {
  const { t } = useKitchen();
  return (
    <>
      <section className="story-spread">
        <Image
          src="/art/leela.webp"
          width={640}
          height={960}
          alt={t(
            "Illustrated portrait of fictional cook Leela",
            "काल्पनिक रसोइया लीला का चित्र",
          )}
        />
        <div>
          <small>{t("For dadis and nanis", "दादी और नानी के लिए")}</small>
          <h2>{t("Put her name on the cover.", "किताब पर उनका नाम।")}</h2>
          <p>
            {t(
              "She knows the tadka is ready by its sound. Save that detail in her words. She can keep the book in the family, or set a price and earn 80% of every demo sale.",
              "तड़का तैयार होने की आवाज़ उन्हें पहचान में आती है। उनकी बात उन्हीं के शब्दों में सहेजें। किताब परिवार में रखें या दाम तय करें। डेमो बिक्री का ८०% उनका है।",
            )}
          </p>
          <blockquote>
            {t(
              "“When they hear the cumin, they'll remember my kitchen.”",
              "“जब वे जीरे की आवाज़ सुनेंगे, उन्हें मेरी रसोई याद आएगी।”",
            )}
          </blockquote>
          <small>{t("Leela · fictional cook", "लीला · काल्पनिक रसोइया")}</small>
        </div>
      </section>
      <section className="book-show">
        <div>
          <small>{t("Inside a family edition", "परिवार की किताब में")}</small>
          <h2>{t("One recipe, two languages.", "एक रेसिपी, दो भाषाएँ।")}</h2>
          <Link href="/book/dal" className="text-link">
            {t("Turn the pages", "पन्ने पलटें")} ↗
          </Link>
        </div>
        <div className="mini-spread">
          <div>
            <small>Leela Sharma</small>
            <h3>Dal tadka</h3>
            <Art r={seeds[0]} />
          </div>
          <div>
            <small>विधि / ०२</small>
            <h3>जीरा चटकने दें।</h3>
            <p>Warm the ghee. Listen for the cumin to crackle.</p>
            <hr />
            <small>From Leela’s kitchen</small>
          </div>
        </div>
      </section>
      <section className="story-spread cook-preview">
        <div>
          <small>{t("Cook along", "साथ पकाएँ")}</small>
          <h2>{t("Both hands in the kitchen.", "दोनों हाथ रसोई में।")}</h2>
          <p>
            {t(
              "Hear each step, ask about the texture, or set a timer while the pot simmers.",
              "हर चरण सुनें, बनावट के बारे में पूछें या पकाते समय टाइमर लगाएँ।",
            )}
          </p>
          <Link className="btn secondary" href="/guide/dal">
            {t("Cook Leela’s dal", "लीला की दाल पकाएँ")} →
          </Link>
        </div>
        <div className="guide-sample">
          <small>{t("Step 2 of 3", "चरण २ / ३")}</small>
          <h3>{t("Wait for the cumin to crackle.", "जीरा चटकने दें।")}</h3>
          <progress max="3" value="2" />
          <p>{t("Say “next step”", "बोलें “अगला चरण”")}</p>
        </div>
      </section>
      <section className="faq">
        <h2>{t("Before you start", "शुरू करने से पहले")}</h2>
        {[
          [
            "Who owns the recipe?",
            "रेसिपी किसकी है?",
            "The cook does. Each book starts private. She decides whether to publish it or share a link.",
            "रसोइये की। हर किताब निजी होती है। उसे प्रकाशित करना या लिंक साझा करना उनका निर्णय है।",
          ],
          [
            "Do I need to type while cooking?",
            "पकाते समय लिखना होगा?",
            "Speak Hindi, Hinglish or English. Svaad asks a follow-up when a measure is unclear.",
            "हिंदी, हिंग्लिश या अंग्रेज़ी में बोलें। माप स्पष्ट न होने पर स्वाद पूछता है।",
          ],
          [
            "When does the camera turn on?",
            "कैमरा कब खुलता है?",
            "You open it during a session and decide which frame to capture. You can skip a photo.",
            "सत्र में आप कैमरा खोलते हैं और चुनते हैं कि कौन सी तस्वीर लेनी है। आप तस्वीर छोड़ सकते हैं।",
          ],
          [
            "How do earnings work?",
            "कमाई कैसे होती है?",
            "Choose the price. The demo credits 80% to the cook. No payment is collected.",
            "दाम आप तय करें। डेमो में ८०% रसोइये के खाते में दिखता है। कोई भुगतान नहीं लिया जाता।",
          ],
        ].map(([en, hi, answer, translation]) => (
          <details key={en}>
            <summary>{t(en, hi)}</summary>
            <p>{t(answer, translation)}</p>
          </details>
        ))}
      </section>
    </>
  );
}
