"use client";
/**
 * The one line of nutrition for a card, a detail page or a cover: "about 190
 * kcal · 10 g protein a serving", with the tags it has earned. The numbers are
 * the middle of the honest range, rounded, so the word "about" is true; the
 * full ranges and how they were counted are on the nutrition card.
 */
import { Flame } from "lucide-react";
import type { HealthTag, NutritionSummary, Range } from "@svaad/contracts";
import { useApp } from "@/lib/app";
import { HEALTH_LABEL } from "@/lib/health";

const mid = (r: Range) => (r.lo + r.hi) / 2;
const kcalAbout = (r: Range) => {
  const m = mid(r);
  return m < 100 ? Math.round(m / 5) * 5 : Math.round(m / 10) * 10;
};
const gAbout = (r: Range) => Math.round(mid(r));

export function TagChips({ tags, max = 2, className = "" }: { tags: HealthTag[]; max?: number; className?: string }) {
  const { t } = useApp();
  if (!tags.length) return null;
  return (
    <span className={"health-tags " + className}>
      {tags.slice(0, max).map((x) => (
        <span key={x} className={"health-tag " + x} title={t(HEALTH_LABEL[x].help.en, HEALTH_LABEL[x].help.hi)}>
          {t(HEALTH_LABEL[x].en, HEALTH_LABEL[x].hi)}
        </span>
      ))}
    </span>
  );
}

export function NutritionLine({ h, tags = 2, onlyPerServing = false, className = "" }: { h: NutritionSummary | null | undefined; tags?: number; onlyPerServing?: boolean; className?: string }) {
  const { t } = useApp();
  if (!h || (onlyPerServing && !h.perServing)) return null;
  const kcal = kcalAbout(h.kcal);
  const protein = gAbout(h.protein);
  return (
    <p className={"health-line " + className} title={t("Estimated from Indian food composition data. Open the recipe for the full range.", "भारतीय खाद्य संरचना आँकड़ों से अनुमान। पूरा दायरा रेसिपी में देखें।")}>
      <span className="health-main">
        <Flame aria-hidden size={14} />
        <span>
          {t(`About ${kcal} kcal · ${protein} g protein`, `लगभग ${kcal} kcal · ${protein} g प्रोटीन`)}
          <small>{h.perServing ? t(" a serving", " प्रति हिस्सा") : t(" whole dish", " पूरी डिश")}</small>
        </span>
      </span>
      {h.perServing && tags > 0 && <TagChips tags={h.tags} max={tags} />}
    </p>
  );
}
