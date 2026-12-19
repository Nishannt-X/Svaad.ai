"use client";
/**
 * A looping, self-contained picture of a live session for the landing page:
 * Svaad's presence, localized captions, the ledger
 * filling in with provenance stamps, and the moment Svaad asks to see the
 * pan. Scripted and fictional; it never touches the microphone.
 */
import Image from "next/image";
import { useEffect, useState } from "react";
import { Camera } from "lucide-react";
import type { Provenance } from "@svaad/contracts";
import { useApp, useReducedMotion } from "@/lib/app";
import { bi, type Bi } from "@/lib/model";
import { Stamp } from "@/components/ui/stamp";

type Who = "cook" | "svaad";
type PreviewRow = { name: Bi; words: Bi; p: Provenance };
type Beat = {
  who: Who;
  text: Bi;
  state: "listening" | "thinking" | "speaking";
  row?: PreviewRow;
  camera?: boolean;
  dish?: boolean;
};

const beats: Beat[] = [
  {
    who: "cook", state: "listening", dish: true,
    text: bi("For halwa, grate two kilos of red carrots.", "हलवे के लिए दो किलो लाल गाजर कस लो।"),
  },
  {
    who: "cook", state: "listening",
    text: bi("Now pour in this much milk.", "अब इतना दूध डाल दो।"),
    row: { name: bi("Milk", "दूध"), words: bi("This much", "इतना"), p: "missing" },
  },
  {
    who: "svaad", state: "speaking",
    text: bi("How much milk for two kilos of carrots?", "दो किलो गाजर में कितना दूध डालें?"),
  },
  {
    who: "cook", state: "listening",
    text: bi("A litre and a half. Full cream.", "डेढ़ लीटर। फुल क्रीम वाला।"),
    row: { name: bi("Milk", "दूध"), words: bi("1½ litres", "डेढ़ लीटर"), p: "said" },
  },
  {
    who: "svaad", state: "speaking", camera: true,
    text: bi("Could you show me the ghee?", "ज़रा घी दिखाएँगी?"),
  },
  {
    who: "cook", state: "listening",
    text: bi("Roast it until it comes away from the sides.", "किनारे छोड़ने तक भूनो।"),
    row: { name: bi("Ghee", "घी"), words: bi("4 tbsp", "चार बड़े चम्मच"), p: "seen" },
  },
];

const carrots: PreviewRow = { name: bi("Red carrots", "लाल गाजर"), words: bi("2 kg", "दो किलो"), p: "said" };

export function HeroPreview() {
  const { t, b } = useApp();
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
  const rows = new Map<string, PreviewRow>();
  for (const item of seen) if (item.row) rows.set(item.row.name.en, item.row);
  const dish = seen.some((b) => b.dish);
  const last = seen.filter((b) => b.who !== beat.who).at(-1);
  const speaker = (who: Who) => who === "svaad" ? t("Svaad", "स्वाद") : t("Cook", "रसोइया");

  return (
    <div className="lp-phone" aria-label={t("Sample session. Svaad asks how much milk and records Savitri’s answer of one and a half litres.", "नमूना सत्र। स्वाद दूध की मात्रा पूछकर सावित्री का जवाब डेढ़ लीटर लिखता है।")} role="img">
      <div className="lp-cam">
        <Image src="/art/gajar-halwa.webp" alt="" fill sizes="(max-width: 900px) 90vw, 420px" priority style={{ objectFit: "cover" }} />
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
              <Camera size={18} aria-hidden /> {t("Svaad wants to see the pan", "स्वाद कड़ाही देखना चाहता है")}
            </p>
          </div>
        )}
        {flash && <div className="lp-flash" aria-hidden />}
      </div>
      <div className="lp-captions" aria-hidden>
        {last && (
          <p className={"lp-cap old " + last.who}>
            <b>{speaker(last.who)}</b> {b(last.text)}
          </p>
        )}
        <p key={i} className={"lp-cap " + beat.who}>
          <b>{speaker(beat.who)}</b> {b(beat.text)}
        </p>
      </div>
      <div className="lp-ledger">
        <div className="lp-ledger-head">
          <span>{t("Recipe so far", "अब तक की रेसिपी")}</span>
          <b className="display">{dish ? t("Gajar halwa", "गाजर का हलवा") : "…"}</b>
        </div>
        <ul>
          {[...(dish ? [carrots] : []), ...rows.values()].map((row) => (
            <li key={row.name.en} className="lp-row">
              <span>{b(row.name)}</span>
              <em>{b(row.words)}</em>
              <Stamp p={row.p} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
