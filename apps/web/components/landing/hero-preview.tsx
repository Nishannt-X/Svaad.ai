"use client";
/**
 * A looping, self-contained picture of a live session for the landing page:
 * Svaad's presence, Hinglish captions with an English gloss, the ledger
 * filling in with provenance stamps, and the moment Svaad asks to see the
 * pan. Scripted and fictional; it never touches the microphone.
 */
import Image from "next/image";
import { useEffect, useState } from "react";
import { Camera } from "lucide-react";
import type { Provenance } from "@svaad/contracts";
import { useApp, useReducedMotion } from "@/lib/app";
import { Stamp } from "@/components/ui/stamp";

type Who = "cook" | "svaad";
type Beat = {
  who: Who;
  text: string;
  gloss: string;
  state: "listening" | "thinking" | "speaking";
  row?: { en: string; hi: string; words: string; p: Provenance };
  camera?: boolean;
  dish?: boolean;
};

const beats: Beat[] = [
  {
    who: "svaad",
    text: "Namaste ji. Aaj kya bana rahi hain?",
    gloss: "Hello. What are you cooking today?",
    state: "speaking",
  },
  {
    who: "cook",
    text: "नाम की ज़रूरत नहीं है, मैं बस आज मैगी बनाना सिखाऊँगी।",
    gloss: "No need for my name, today I'll just teach Maggi.",
    state: "listening",
    dish: true,
  },
  {
    who: "svaad",
    text: "Theek hai ji, masala Maggi. Pehle kya daalti hain?",
    gloss: "All right, masala Maggi. What goes in first?",
    state: "speaking",
  },
  {
    who: "cook",
    text: "Itna paani daalo, ubaal aane do.",
    gloss: "Put in this much water, let it boil.",
    state: "listening",
    row: { en: "Water", hi: "पानी", words: "itna", p: "missing" },
  },
  {
    who: "svaad",
    text: "Itna matlab kitna ji? Ek cup, ya do?",
    gloss: "How much is 'this much'? One cup or two?",
    state: "speaking",
  },
  {
    who: "cook",
    text: "Do cup se thoda kam.",
    gloss: "A little less than two cups.",
    state: "listening",
    row: { en: "Water", hi: "पानी", words: "do cup se thoda kam", p: "estimated" },
  },
  {
    who: "svaad",
    text: "Tadke ka rang ek baari camera mein dikha dijiye.",
    gloss: "Please show me the colour of the tadka on camera.",
    state: "speaking",
    camera: true,
  },
  {
    who: "svaad",
    text: "Sunehra pyaaz, ek chammach ghee. Photo le li.",
    gloss: "Golden onions, one spoon of ghee. Photo taken.",
    state: "thinking",
    row: { en: "Ghee", hi: "घी", words: "ek chammach", p: "seen" },
  },
];

const fixed = [{ en: "Maggi noodles", hi: "मैगी नूडल्स", words: "do packet", p: "said" as Provenance }];

export function HeroPreview() {
  const { t, lang } = useApp();
  const reduce = useReducedMotion();
  const [i, setI] = useState(reduce ? beats.length - 1 : 0);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    if (reduce) return;
    const beat = beats[i];
    const wait = beat.camera ? 3400 : 2600;
    const id = setTimeout(() => {
      if (beat.camera) {
        setFlash(true);
        setTimeout(() => setFlash(false), 260);
      }
      setI((n) => (n + 1) % beats.length);
    }, wait);
    return () => clearTimeout(id);
  }, [i, reduce]);

  const beat = beats[i];
  const seen = beats.slice(0, i + 1);
  const rows = new Map<string, NonNullable<Beat["row"]>>();
  for (const b of seen) if (b.row) rows.set(b.row.en, b.row);
  const dish = seen.some((b) => b.dish);
  const last = seen.filter((b) => b.who !== beat.who).at(-1);

  return (
    <div className="lp-phone" aria-label={t("A sample live session", "एक नमूना लाइव सत्र")} role="img">
      <div className="lp-cam">
        <Image src="/art/kitchen.webp" alt="" fill sizes="(max-width: 900px) 90vw, 420px" priority style={{ objectFit: "cover" }} />
        <div className="lp-cam-shade" />
        <span className="lp-live">
          <i aria-hidden /> {t("Sample session", "नमूना सत्र")}
        </span>
        <div className={"lp-presence " + beat.state} aria-hidden>
          <span />
          <span />
          <span />
        </div>
        {beat.camera && (
          <div className="lp-camreq">
            <div className="lp-frame" aria-hidden />
            <p>
              <Camera size={18} aria-hidden /> {t("Svaad wants to see the pan", "Svaad कड़ाही देखना चाहता है")}
            </p>
          </div>
        )}
        {flash && <div className="lp-flash" aria-hidden />}
      </div>
      <div className="lp-captions" aria-hidden>
        {last && (
          <p className={"lp-cap old " + last.who}>
            <b>{last.who === "svaad" ? "Svaad" : t("Cook", "रसोइया")}</b> {last.text}
          </p>
        )}
        <p key={i} className={"lp-cap " + beat.who}>
          <b>{beat.who === "svaad" ? "Svaad" : t("Cook", "रसोइया")}</b> {beat.text}
          {lang === "en" && <small>{beat.gloss}</small>}
        </p>
      </div>
      <div className="lp-ledger">
        <div className="lp-ledger-head">
          <span>{t("Recipe so far", "अब तक की रेसिपी")}</span>
          <b className="display">{dish ? t("Masala Maggi", "मसाला मैगी") : "…"}</b>
        </div>
        <ul>
          {(dish ? fixed : []).concat([...rows.values()]).map((r) => (
            <li key={r.en + r.p} className="lp-row">
              <span>{lang === "hi" ? r.hi : r.en}</span>
              <em>{r.words}</em>
              <Stamp p={r.p} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
