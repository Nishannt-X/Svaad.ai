/**
 * The questions Svaad asks by itself during a capture session: what is still
 * missing, unclear or unsafe in the recipe. Built from the ledger alone, so a
 * question disappears as soon as the cook's words settle it.
 */
import { isUnheardQuantityText, type Bilingual, type Ingredient, type OpenQuestion, type RecipeLedger } from "@svaad/contracts";
import { cookingWithoutEnd, unclearAmount } from "@svaad/contracts/kitchen-sense";
import { STEP_DONE_QUESTION } from "../brain/ledger-ops";
import { checkQuestionId, kitchenSense, type Check } from "../brain/kitchen-sense";

export interface Clarification {
  id: string;
  /** What this question covers. A combined question covers several; each is asked once. */
  keys: string[];
  refIds: string[];
  about: "quantity" | "duration" | "cue" | "step" | "servings" | "other";
  question: Bilingual;
  /** Ledger questions this one stands for; the session adds those that do not exist yet. */
  ledgerQuestions: Pick<OpenQuestion, "id" | "about" | "refId" | "question" | "check">[];
}

const isSafety = (check: Check) => /^(?:meat-done:|rajma-boil:|rice-kept-warm$)/.test(check.id);
const isAmount = (check: Check) => /^(?:amount-|unit-)/.test(check.id);

const ledgerQuestion = (check: Check): Clarification["ledgerQuestions"][number] => ({
  id: checkQuestionId(check),
  about: check.about,
  refId: check.refId,
  question: check.text,
  check: { severity: check.severity, why: check.why, source: "rules" },
});

function fromCheck(check: Check): Clarification {
  const about = check.id.startsWith("meat-done:") ? "cue"
    : isAmount(check) ? "quantity"
    : check.about === "ingredient" ? "step"
    : check.about === "step" && /^(?:duration-|whistles:|fry-long:|step-long:)/.test(check.id) ? "duration"
    : check.about;
  return { id: check.id, keys: [check.id], refIds: check.refId ? [check.refId] : [], about, question: check.text, ledgerQuestions: [ledgerQuestion(check)] };
}

function listOf(names: string[], and: string): string {
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} ${and} ${names.at(-1)}` : (names[0] ?? "");
}

/** One question for every listed ingredient that no step uses. */
function fromUnused(checks: Check[], ledger: RecipeLedger): Clarification[] {
  if (!checks.length) return [];
  const names = checks.flatMap((c) => ledger.ingredients.filter((i) => i.id === c.refId).map((i) => i.name));
  return [{
    id: "unused",
    keys: checks.map((c) => c.id),
    refIds: checks.flatMap((c) => c.refId ?? []),
    about: "step",
    question: names.length === 1 ? checks[0]!.text : {
      en: `When do the ${listOf(names.map((n) => n.en || n.hi), "and")} go in?`,
      hi: `${listOf(names.map((n) => n.hi || n.en), "और")} कब डालते हैं?`,
    },
    ledgerQuestions: checks.map(ledgerQuestion),
  }];
}

function amountQuestion(ingredient: Ingredient, ledger: RecipeLedger): Clarification | null {
  const { quantity, name } = ingredient;
  const missing = quantity.provenance === "missing" || isUnheardQuantityText(quantity.text);
  if (ingredient.optional || (!missing && !unclearAmount(ingredient))) return null;
  const existing = ledger.openQuestions.find((q) => q.refId === ingredient.id && q.about === "ingredient" && !q.check && !q.fromBuyers);
  // Any wording marks a gap question "answered", so for unclear wording only a refusal counts.
  if (existing?.status === "dismissed" || (missing && existing?.status === "answered")) return null;
  const en = name.en || name.hi;
  const hi = name.hi || name.en;
  const words = quantity.text || `${quantity.amount ?? ""} ${quantity.unit ?? ""}`.trim();
  const question = missing
    ? { en: `How much ${en} did you use?`, hi: `${hi} की मात्रा कितनी थी?` }
    : { en: `I noted “${words}” for ${en}. How much is that?`, hi: `मैंने ${hi} के लिए “${words}” लिखा है। यह कितनी मात्रा है?` };
  return {
    id: `quantity:${ingredient.id}`,
    keys: [`quantity:${ingredient.id}`],
    refIds: [ingredient.id],
    about: "quantity",
    question,
    ledgerQuestions: [existing ?? { id: `q_amount_${ingredient.id}`, about: "ingredient", refId: ingredient.id, question }],
  };
}

/**
 * The open questions, most important first: safety, other doubts, amounts,
 * where unused ingredients go in, and how a cooking step ends.
 * `final` adds what can only be judged once the cook has finished.
 * `skip` drops what has already been asked.
 */
export function captureClarifications(ledger: RecipeLedger, o: { final: boolean; skip?: (key: string) => boolean }): Clarification[] {
  const checks = kitchenSense(ledger, { final: o.final });
  const settledIds = new Set(ledger.openQuestions.filter((q) => q.status === "answered" || q.status === "dismissed").map((q) => q.id));
  const settled = (check: Check) => settledIds.has(checkQuestionId(check));
  const open = checks.filter((c) => !settled(c) && !o.skip?.(c.id));
  const doubts = open.filter((c) => c.severity === "ask");

  // Settled doubts still count here: the cook has been asked about that item already.
  const amounts = ledger.ingredients
    .filter((i) => !checks.some((c) => c.refId === i.id && isAmount(c)))
    .flatMap((i) => amountQuestion(i, ledger) ?? []);

  const doubted = new Set(checks.filter((c) => c.severity === "ask").map((c) => c.refId));
  // How meat or eggs are done is one safety question at the end, so it is never asked per step as well.
  const meat = (o.final ? checks : kitchenSense(ledger, { final: true })).filter((c) => /^(?:meat-done|rajma-boil):/.test(c.id));
  let previousCovered = false;
  const timing = ledger.steps.flatMap((step, index): Clarification[] => {
    const { action } = step;
    const text = `${action.en} ${action.hi}`.toLowerCase();
    const named = meat.some((c) => {
      const ingredient = ledger.ingredients.find((i) => i.id === c.refId);
      return step.ingredientIds.includes(c.refId!) || [ingredient?.name.en, ingredient?.name.hi].some((n) => n && text.includes(n.toLowerCase()));
    });
    // "Cook it" right after the eggs go in is still about the eggs.
    const covered = named || (previousCovered && !step.ingredientIds.length);
    previousCovered = covered;
    // The most recent step can still be in progress while the cook is narrating.
    if (!o.final && index === ledger.steps.length - 1) return [];
    if (covered || doubted.has(step.id) || !cookingWithoutEnd(step)) return [];
    const id = STEP_DONE_QUESTION + step.id;
    if (settledIds.has(id)) return [];
    const question = {
      en: `For “${action.en || action.hi}”, how do you know it’s done?`,
      hi: `“${action.hi || action.en}” के लिए, कैसे पता चलता है कि पक गया?`,
    };
    return [{
      id: `cooking-done:${step.id}`,
      keys: [`cooking-done:${step.id}`],
      refIds: [step.id],
      about: "cue",
      question,
      ledgerQuestions: [{ id, about: "step", refId: step.id, question }],
    }];
  });

  // Doubts the model wrote down, during the call or while checking an earlier one.
  const noted = ledger.openQuestions.filter((q) => (q.status === "open" || q.status === "asked") && !q.fromBuyers && !q.id.startsWith(STEP_DONE_QUESTION) &&
    (q.check ? q.check.source === "model" : !(q.about === "ingredient" && q.refId)));

  return [
    ...doubts.filter(isSafety).map(fromCheck),
    ...doubts.filter((c) => !isSafety(c)).map(fromCheck),
    ...amounts.filter((q) => !o.skip?.(q.id)),
    ...fromUnused(o.final ? open.filter((c) => c.id.startsWith("unused:")) : [], ledger),
    ...timing.filter((q) => !o.skip?.(q.id)),
    ...(o.final ? noted : []).filter((q) => !o.skip?.(q.id)).map((q): Clarification => ({
      id: q.id, keys: [q.id], refIds: q.refId ? [q.refId] : [],
      about: q.about === "step" || q.about === "servings" ? q.about : "other",
      question: q.question, ledgerQuestions: [q],
    })),
  ];
}

/** Tells the brain which question the cook's next words may answer. */
export function clarificationPrompt(question: Clarification | null, finishing: boolean): string | undefined {
  if (!question) return finishing ? "FINISH CLARIFICATION: The cook is closing the call. Record any facts and stay silent." : undefined;
  const refs = question.refIds.length ? ` (ledger refs: ${question.refIds.join(", ")})` : "";
  const ids = question.ledgerQuestions.length ? `, ledger question ids: ${question.ledgerQuestions.map((q) => q.id).join(", ")}` : "";
  const how = question.id === "unused" ? " Add each ingredient to the step where the cook says it goes in." : "";
  return `${finishing ? "FINISH" : "LIVE"} CLARIFICATION: Svaad asked ${JSON.stringify(question.question.en)}, about ${question.about}${refs}${ids}.${how}`;
}
