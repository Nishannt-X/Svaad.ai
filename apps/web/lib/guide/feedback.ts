import type { CreateFeedbackRequest, FeedbackTag, RecipeLedger } from "@svaad/contracts";
import type { Answer } from "./answer";

export const feedbackLabels: Record<FeedbackTag, [string, string]> = {
  came_out_well: ["Came out well", "अच्छी बनी"],
  too_salty: ["Too salty", "नमक ज़्यादा"],
  too_spicy: ["Too spicy", "मिर्च ज़्यादा"],
  too_oily: ["Too oily", "तेल ज़्यादा"],
  amounts_unclear: ["Amounts unclear", "मात्रा साफ़ नहीं थी"],
  took_longer: ["Took longer", "ज़्यादा समय लगा"],
};

/** Local guide only. Send a recipe-related gap, never an unrelated remark. */
export function guideGap(text: string, answer: Answer, ledger: RecipeLedger, index: number): CreateFeedbackRequest | null {
  const step = ledger.steps[index];
  if (!step) return null;
  const question = { kind: "question" as const, text };
  if (/\b(instead|substitute|replace|swap|ki jagah)\b|की जगह|बदले में/i.test(text)) return { ...question, stepId: step.id };
  if (answer.kind === "quantity") {
    const uncertain = ledger.ingredients.filter((i) =>
      answer.ingredientIds.includes(i.id) && (i.quantity.provenance === "estimated" || i.quantity.provenance === "missing"),
    );
    if (!uncertain.length) return null;
    return uncertain.length === 1 ? { ...question, ingredientId: uncertain[0].id } : { ...question, stepId: step.id };
  }
  if (answer.kind === "heat" && !step.heat) return { ...question, stepId: step.id };
  if (answer.kind === "time") {
    const wantsCue = /\b(done|ready|ho gaya|ho gayi)\b|तैयार|हो गया|हो गई/i.test(text);
    const missing = wantsCue ? !step.sensoryCues.length : !step.durationText && !step.durationSec && !step.timedSec;
    if (missing) return { ...question, stepId: step.id };
  }
  return null;
}
