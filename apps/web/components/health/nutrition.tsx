"use client";
/**
 * Estimated nutrition as honest ranges. The solid part of each bar is the
 * low end, the paler part runs to the high end; both are a share of a day's
 * reference amount. Tap "How Svaad counted it" to see every ingredient, the
 * food it was counted as, and where the grams came from.
 */
import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  HeartPulse,
  Info,
  Leaf,
  Scale,
  ThumbsUp,
} from "lucide-react";
import type { Nutrition, NutritionItem, Range } from "@svaad/contracts";
import { client } from "@/lib/api";
import { useApp } from "@/lib/app";

/** Daily reference amounts (adult, 2,000 kcal) used only to put a serving in proportion. */
const DAILY = {
  protein: 50,
  carbs: 275,
  fat: 70,
  satFat: 20,
  sugar: 25,
  fibre: 25,
  sodium: 2000,
} as const;
type Row = keyof typeof DAILY;

const num = (n: number) =>
  n >= 100
    ? Math.round(n).toLocaleString("en-IN")
    : n >= 10
      ? String(Math.round(n))
      : String(Math.round(n * 10) / 10);
export const fmtRange = (r: Range, unit = "") => {
  const lo = num(r.lo);
  const hi = num(r.hi);
  return (lo === hi ? lo : `${lo}–${hi}`) + (unit ? ` ${unit}` : "");
};

/** Fetch the recipe's nutrition and refresh it when the recipe changes. */
export function useNutrition(id: string, version: number | null) {
  const [n, setN] = useState<Nutrition | null>(null);
  useEffect(() => {
    if (version == null) return;
    let gone = false;
    // A short pause so a burst of edits fetches once.
    const timer = setTimeout(() => {
      client
        .nutrition(id)
        .then((x) => !gone && setN(x))
        .catch(() => undefined);
    }, 600);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [id, version]);
  return n;
}

export function NutritionCard({
  n,
  className = "",
}: {
  n: Nutrition;
  className?: string;
}) {
  const { t, b } = useApp();
  const [open, setOpen] = useState(false);
  const counted = n.items.filter((i) => i.basis !== "none" && i.food !== null);
  if (!counted.length) return null;
  const per = !!n.servings;
  const v = per ? n.perServing : n.whole;
  const servings = n.servings ? fmtRange(n.servings) : "";
  const rows: { k: Row; en: string; hi: string; unit: string }[] = [
    { k: "protein", en: "Protein", hi: "प्रोटीन", unit: "g" },
    { k: "carbs", en: "Carbs", hi: "कार्ब्स", unit: "g" },
    { k: "fat", en: "Fat", hi: "फ़ैट", unit: "g" },
    { k: "satFat", en: "Saturated fat", hi: "सैचुरेटेड फ़ैट", unit: "g" },
    { k: "sugar", en: "Sugar", hi: "शक्कर", unit: "g" },
    { k: "fibre", en: "Fibre", hi: "फ़ाइबर", unit: "g" },
    { k: "sodium", en: "Sodium", hi: "सोडियम", unit: "mg" },
  ];
  const conf = {
    good: t("Close estimate", "काफ़ी पक्का अंदाज़ा"),
    rough: t("Rough estimate", "मोटा अंदाज़ा"),
    very_rough: t("Very rough estimate", "बहुत मोटा अंदाज़ा"),
  }[n.confidence];
  const left = n.items.filter(
    (i) => i.basis === "none" && !/water/i.test(i.why),
  );
  const dbs = new Set(n.items.flatMap((i) => (i.db ?? "").split(", ")).filter(Boolean));

  return (
    <section className={"nut " + className} aria-label={t("Nutrition", "पोषण")}>
      <header className="nut-head">
        <HeartPulse aria-hidden />
        <div>
          <h2 className="display h3">{t("Nutrition", "पोषण")}</h2>
          <p className="nut-sub">
            {per
              ? t(
                  `Per serving · serves ${servings}`,
                  `एक हिस्सा · ${servings} लोगों के लिए`,
                )
              : t("Whole dish · servings not given", "पूरी डिश · हिस्से नहीं बताए")}
          </p>
        </div>
        <span className={"nut-conf " + n.confidence}>{conf}</span>
      </header>

      <p className="nut-kcal">
        <strong>{fmtRange(v.kcal)}</strong> <span>kcal</span>
      </p>

      <ul className="nut-rows">
        {rows.map((r) => {
          const x = v[r.k];
          const lo = per ? Math.min(100, (x.lo / DAILY[r.k]) * 100) : 0;
          const hi = per ? Math.min(100, (x.hi / DAILY[r.k]) * 100) : 0;
          return (
            <li
              key={r.k}
              className="nut-row"
              title={
                per
                  ? t(
                      `${fmtRange(x, r.unit)}: ${Math.round(lo)}–${Math.round(hi)}% of a day's reference (${DAILY[r.k]} ${r.unit})`,
                      `${fmtRange(x, r.unit)}: रोज़ की ज़रूरत (${DAILY[r.k]} ${r.unit}) का ${Math.round(lo)}–${Math.round(hi)}%`,
                    )
                  : undefined
              }
            >
              <span className="nut-name">{t(r.en, r.hi)}</span>
              {per && (
                <span className="nut-bar" aria-hidden>
                  <span className="nut-hi" style={{ width: `${hi}%` }} />
                  <span className="nut-lo" style={{ width: `${lo}%` }} />
                </span>
              )}
              <span className="nut-val">{fmtRange(x, r.unit)}</span>
            </li>
          );
        })}
      </ul>
      {per && (
        <p className="nut-scale">
          {t(
            "Bars: share of a day's reference amount. Solid = low end, pale = high end.",
            "पट्टी: रोज़ की ज़रूरत का हिस्सा। गाढ़ा = कम से कम, हल्का = ज़्यादा से ज़्यादा।",
          )}
        </p>
      )}

      {n.highlights.length > 0 && (
        <ul className="nut-notes">
          {n.highlights.map((h, i) => (
            <li key={i} className={h.kind}>
              {h.kind === "watch" ? (
                <AlertTriangle aria-hidden />
              ) : h.kind === "good" ? (
                <ThumbsUp aria-hidden />
              ) : (
                <Info aria-hidden />
              )}
              <span>
                <b className="sr-only">
                  {h.kind === "watch"
                    ? t("Watch: ", "ध्यान दें: ")
                    : h.kind === "good"
                      ? t("Good: ", "अच्छा: ")
                      : ""}
                </b>
                {b(h.text)}
              </span>
            </li>
          ))}
        </ul>
      )}

      {n.reference && <CrossCheck r={n.reference} />}

      {n.swaps.length > 0 && (
        <div className="nut-swaps">
          <h3>
            <Leaf aria-hidden />{" "}
            {t("If you want it lighter", "हल्का बनाना हो तो")}
          </h3>
          <ul>
            {n.swaps.map((s, i) => (
              <li key={i}>{b(s)}</li>
            ))}
          </ul>
        </div>
      )}

      <button
        className="nut-more"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronDown aria-hidden className={open ? "up" : ""} />
        {t(
          `How Svaad counted it (${n.items.length})`,
          `Svaad ने कैसे गिना (${n.items.length})`,
        )}
      </button>
      {open && (
        <ol className="nut-items">
          {n.items.map((i) => (
            <ItemLine key={i.ingredientId} i={i} />
          ))}
        </ol>
      )}
      {!open && left.length > 0 && (
        <p className="nut-left">
          {t("Not counted: ", "गिना नहीं गया: ")}
          {left.map((i) => b(i.name)).join(", ")}
        </p>
      )}

      <p className="nut-foot">
        {t("Worked out from each raw ingredient and its amount in this recipe. ", "इस रेसिपी की हर कच्ची सामग्री और उसकी मात्रा से गिना गया। ")}
        {t("Data: ", "आँकड़े: ")}
        {[
          dbs.has("IFCT 2017") && t("Indian Food Composition Tables 2017 (NIN, ICMR)", "भारतीय खाद्य संरचना तालिका 2017 (NIN, ICMR)"),
          dbs.has("USDA SR Legacy") && t("USDA FoodData Central", "USDA FoodData Central"),
          (dbs.has("INDB 2024") || n.reference) && t("Indian Nutrient Databank (Anuvaad)", "इंडियन न्यूट्रिएंट डेटाबैंक (अनुवाद)"),
        ]
          .filter(Boolean)
          .join(" · ")}
        {t(". General information, not medical advice.", "। यह सामान्य जानकारी है, डॉक्टरी सलाह नहीं।")}
      </p>
    </section>
  );
}

function ItemLine({ i }: { i: NutritionItem }) {
  const { t, b } = useApp();
  const tag = {
    exact: t("weighed", "तौला हुआ"),
    household: t("home measure", "घर का नाप"),
    typical: t("usual amount", "आम मात्रा"),
    none: t("not counted", "नहीं गिना"),
  }[i.basis];
  return (
    <li className={"nut-item " + i.basis}>
      <div className="nut-item-top">
        <span className="nut-item-name">{b(i.name)}</span>
        <span className="nut-tag">{tag}</span>
        {i.kcal && (
          <span className="nut-item-kcal">{fmtRange(i.kcal, "kcal")}</span>
        )}
      </div>
      <p className="nut-why">{i.why}</p>
      {i.food && (
        <p className="nut-src">
          {t("Counted as", "गिना गया")}: {i.food}
          {i.db ? ` · ${i.db}` : ""}
          {i.approx ? ` · ${i.approx}` : ""}
        </p>
      )}
    </li>
  );
}

/** The same dish in INDB, beside Svaad's count. A check only: INDB's numbers never go into Svaad's. */
function CrossCheck({ r }: { r: NonNullable<Nutrition["reference"]> }) {
  const { t } = useApp();
  const name = r.name;
  const verdict = {
    in_line: t(`In line with the usual ${name}.`, `आम ${name} जैसा ही।`),
    higher: t(`Richer than the usual ${name}: more oil, ghee or sugar than most would explain it.`, `आम ${name} से भारी: ज़्यादा तेल, घी या चीनी इसकी वजह हो सकती है।`),
    lower: t(`Lighter than the usual ${name}.`, `आम ${name} से हल्का।`),
    unknown: t(`Servings were not given, so it cannot be compared per serving.`, `कितने लोगों के लिए है, यह नहीं बताया, इसलिए हिस्से के हिसाब से तुलना नहीं हो सकती।`),
  }[r.verdict];
  return (
    <div className={"nut-ref " + r.verdict}>
      <h3>
        <Scale aria-hidden /> {t("Cross-check", "मिलान")}
      </h3>
      <p>{verdict}</p>
      <p className="nut-ref-src">
        {t(
          `Indian Nutrient Databank: one ${r.serving.unit} of ${name} (${r.serving.grams} g) is about ${r.perServing.kcal} kcal and ${Math.round(r.perServing.protein)} g protein${r.match === "close" ? " (a close match by name)" : ""}. A check only; it is not used in the numbers above.`,
          `इंडियन न्यूट्रिएंट डेटाबैंक: ${name} का एक ${r.serving.unit} (${r.serving.grams} g) लगभग ${r.perServing.kcal} kcal और ${Math.round(r.perServing.protein)} g प्रोटीन${r.match === "close" ? " (नाम से मिलता-जुलता)" : ""}। सिर्फ़ मिलान के लिए; ऊपर के आँकड़ों में इसे नहीं जोड़ा गया।`,
        )}
      </p>
    </div>
  );
}
