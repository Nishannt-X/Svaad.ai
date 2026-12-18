"use client";
/**
 * "What Svaad remembers" on the profile page: the facts Svaad keeps about this
 * cook across sessions, each with the words it came from and a delete button,
 * and a live camera sheet to measure her own katori, chammach or glass next to
 * a ₹10 coin.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Ruler, Trash2, X } from "lucide-react";
import type { CookFact, MeasureUnit, VesselEstimate } from "@svaad/contracts";
import { useApp } from "@/lib/app";
import { client, serviceMode } from "@/lib/api";
import { firstFrame, grabJpeg, openCamera } from "@/lib/session/media";
import { Button } from "@/components/ui/button";

const UNITS: { id: MeasureUnit; en: string; hi: string }[] = [
  { id: "katori", en: "Katori", hi: "कटोरी" },
  { id: "chammach", en: "Chammach", hi: "चम्मच" },
  { id: "glass", en: "Glass", hi: "गिलास" },
];

export function CookMemory() {
  const { t, toast } = useApp();
  const [facts, setFacts] = useState<CookFact[] | null>(null);
  const [measuring, setMeasuring] = useState(false);

  const load = useCallback(() => {
    client
      .memory()
      .then(setFacts)
      .catch(() => setFacts([]));
  }, []);
  useEffect(load, [load]);

  async function forget(f: CookFact) {
    try {
      await client.forgetMemory(f.id);
      setFacts((xs) => (xs ?? []).filter((x) => x.id !== f.id));
      toast(t("Forgotten", "भुला दिया"), "ok");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  }

  return (
    <section className="card pf-section mem" aria-labelledby="mem-title">
      <h2 id="mem-title">{t("What Svaad remembers", "Svaad को क्या याद है")}</h2>
      <p className="muted mem-lede">
        {t(
          "Things you told or showed Svaad, so it does not ask again. Svaad only suggests from these; it never fills an amount by itself.",
          "जो आपने Svaad को बताया या दिखाया, ताकि वह दोबारा न पूछे। Svaad इनसे सिर्फ़ सुझाव देता है, कोई मात्रा खुद नहीं भरता।",
        )}
      </p>
      {facts === null ? (
        <p className="faint">{t("Loading…", "लोड हो रहा है…")}</p>
      ) : facts.length === 0 ? (
        <p className="faint">
          {serviceMode
            ? t("Nothing yet. Svaad learns as you cook with it.", "अभी कुछ नहीं। आपके साथ पकाते-पकाते Svaad सीखता है।")
            : t("Demo mode keeps no memory; connect the Svaad service to use it.", "डेमो मोड में कुछ याद नहीं रहता; इसके लिए Svaad सेवा से जुड़ें।")}
        </p>
      ) : (
        <ul className="mem-list">
          {facts.map((f) => (
            <li key={f.id} className="mem-item">
              <div className="mem-body">
                <p className="mem-text">{t(f.text.en || f.text.hi, f.text.hi || f.text.en)}</p>
                <p className="mem-src faint">
                  {f.source.words
                    ? t(`You said: "${f.source.words}"`, `आपने कहा: "${f.source.words}"`)
                    : f.value?.how === "camera"
                      ? t("Measured on camera", "कैमरे पर नापा")
                      : ""}
                  {" · "}
                  {new Date(f.at).toLocaleDateString()}
                </p>
              </div>
              {f.source.frameUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="mem-thumb" src={f.source.frameUrl} alt={t("The picture it was measured from", "जिस फ़ोटो से नापा")} />
              )}
              <Button variant="quiet" size="icon" aria-label={t("Forget this", "इसे भुला दें")} onClick={() => void forget(f)}>
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button variant="secondary" size="big" onClick={() => setMeasuring(true)} disabled={!serviceMode}>
        <Ruler aria-hidden /> {t("Measure my katori / chammach / glass", "मेरी कटोरी / चम्मच / गिलास नापें")}
      </Button>
      {measuring && (
        <MeasureSheet
          onClose={() => setMeasuring(false)}
          onSaved={() => {
            load();
          }}
        />
      )}
    </section>
  );
}

type Phase = "opening" | "aim" | "measuring" | "done" | "blocked" | "failed";

/** A live camera viewfinder: aim at the vessel with a ₹10 coin beside it, tap Measure. */
function MeasureSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { t } = useApp();
  const video = useRef<HTMLVideoElement>(null);
  const stop = useRef<(() => void) | null>(null);
  const [unit, setUnit] = useState<MeasureUnit>("katori");
  const [phase, setPhase] = useState<Phase>("opening");
  const [result, setResult] = useState<VesselEstimate | null>(null);
  const [problem, setProblem] = useState<{ en: string; hi: string } | null>(null);

  const open = useCallback(async () => {
    const v = video.current;
    if (!v) return;
    stop.current?.();
    setPhase("opening");
    try {
      stop.current = await openCamera(v);
      await firstFrame(v, 8000);
      setPhase("aim");
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      setPhase(name === "NotAllowedError" || name === "SecurityError" ? "blocked" : "failed");
    }
  }, []);

  useEffect(() => {
    const start = setTimeout(() => void open(), 0);
    return () => {
      clearTimeout(start);
      stop.current?.();
    };
  }, [open]);

  async function measure() {
    const v = video.current;
    if (!v) return;
    const jpeg = grabJpeg(v, 1280, 0.85);
    setPhase("measuring");
    setProblem(null);
    try {
      const r = await client.calibrate(unit, jpeg);
      if (r.ok) {
        setResult(r.estimate);
        setPhase("done");
        stop.current?.();
        onSaved();
      } else {
        setProblem(r.message);
        setPhase("aim");
      }
    } catch (e) {
      setProblem({ en: e instanceof Error ? e.message : String(e), hi: "अभी नाप नहीं पाए। फिर कोशिश कीजिए।" });
      setPhase("aim");
    }
  }

  const name = UNITS.find((u) => u.id === unit)!;

  return (
    <div className="mem-sheet" role="dialog" aria-modal="true" aria-labelledby="mem-sheet-title">
      <div className="mem-sheet-head">
        <h3 id="mem-sheet-title">{t("Measure your vessel", "अपना बर्तन नापें")}</h3>
        <Button variant="quiet" size="icon" aria-label={t("Close", "बंद करें")} onClick={onClose}>
          <X aria-hidden />
        </Button>
      </div>
      <div className="mem-units" role="radiogroup" aria-label={t("Which one?", "कौन सा?")}>
        {UNITS.map((u) => (
          <button
            key={u.id}
            type="button"
            role="radio"
            aria-checked={unit === u.id}
            className={unit === u.id ? "mem-unit on" : "mem-unit"}
            disabled={phase === "measuring" || phase === "done"}
            onClick={() => setUnit(u.id)}
          >
            {t(u.en, u.hi)}
          </button>
        ))}
      </div>
      <div className="mem-view">
        <video ref={video} playsInline muted className={phase === "done" ? "mem-video off" : "mem-video"} />
        {phase === "aim" && <div className="mem-guide" aria-hidden />}
        {phase === "opening" && <p className="mem-over">{t("Opening the camera…", "कैमरा खुल रहा है…")}</p>}
        {phase === "measuring" && <p className="mem-over">{t("Measuring…", "नाप रहे हैं…")}</p>}
        {phase === "blocked" && (
          <p className="mem-over">{t("Camera permission is off. Allow the camera for this site in your browser settings, then try again.", "कैमरे की अनुमति बंद है। ब्राउज़र सेटिंग में इस साइट के लिए कैमरा चालू करें, फिर कोशिश करें।")}</p>
        )}
        {phase === "failed" && <p className="mem-over">{t("The camera did not open.", "कैमरा नहीं खुला।")}</p>}
        {phase === "done" && result && (
          <div className="mem-result">
            <p className="display">
              {t(`Your ${name.en.toLowerCase()} holds about ${result.ml.lo}–${result.ml.hi} ml`, `आपकी ${name.hi} में लगभग ${result.ml.lo}–${result.ml.hi} ml आता है`)}
            </p>
            <p className="faint">
              {t(
                `About ${result.rimMm} mm across and ${result.depthMm} mm deep, measured against a ${result.reference}. Saved.`,
                `चौड़ाई लगभग ${result.rimMm} mm, गहराई ${result.depthMm} mm; ${result.reference} से नापा। सहेज लिया।`,
              )}
            </p>
          </div>
        )}
      </div>
      <p className="mem-tip">
        {problem
          ? t(problem.en, problem.hi)
          : t(
              `Put your ${name.en.toLowerCase()} on the counter with a ₹10 coin right next to it, and hold the phone a little above, so both are in the picture.`,
              `अपनी ${name.hi} रसोई के स्लैब पर रखें, ठीक पास में ₹10 का सिक्का रखें, और फ़ोन थोड़ा ऊपर से पकड़ें ताकि दोनों फ़ोटो में आएँ।`,
            )}
      </p>
      {phase === "done" ? (
        <Button variant="leaf" size="big" onClick={onClose}>
          {t("Done", "हो गया")}
        </Button>
      ) : phase === "blocked" || phase === "failed" ? (
        <Button variant="secondary" size="big" onClick={() => void open()}>
          <Camera aria-hidden /> {t("Try the camera again", "कैमरा फिर से खोलें")}
        </Button>
      ) : (
        <Button variant="leaf" size="big" onClick={() => void measure()} disabled={phase !== "aim"}>
          <Ruler aria-hidden /> {t("Measure", "नापें")}
        </Button>
      )}
    </div>
  );
}
