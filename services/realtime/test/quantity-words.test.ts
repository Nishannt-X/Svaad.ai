import { expect, test } from "bun:test";
import { countFromIngredientWords, emptyLedger, Ingredient, Step } from "@svaad/contracts";
import { byKey, gramsFor, measureFromWords, nutritionOfLedger } from "@svaad/contracts/health";
import { kitchenSense, unclearAmount } from "@svaad/contracts/kitchen-sense";
import { applyOps } from "../src/brain/ledger-ops";
import { IngredientOp } from "../src/brain/schema";
import { sanitize } from "../src/brain/scribe";

const capsicum = { en: "Capsicum", hi: "शिमला मिर्च" };
const ingredient = (data: Record<string, unknown>) => IngredientOp.parse({ op: "ingredient", ...capsicum, ...data });

test("unheard quantity opens a question and an explicit count answers it", () => {
  const first = applyOps(emptyLedger("recipe"), [ingredient({ qty_text: "Foreign", provenance: "said" })]).ledger;
  expect(first.ingredients[0]?.quantity).toMatchObject({ amount: null, unit: null, text: "", provenance: "missing" });
  expect(first.openQuestions).toMatchObject([{ about: "ingredient", refId: "ing_1", status: "open" }]);

  const next = applyOps(first, [ingredient({ ref: "ing_1", qty_text: "One capsicum", provenance: "said" })]).ledger;
  expect(next.ingredients[0]?.quantity).toMatchObject({ amount: 1, unit: "piece", text: "One capsicum", provenance: "said" });
  expect(next.openQuestions).toMatchObject([{ status: "answered" }]);

  const malformed = applyOps(next, [ingredient({ ref: "ing_1", qty_text: "[inaudible]", provenance: "said" })]).ledger;
  expect(malformed.ingredients[0]?.quantity).toEqual(next.ingredients[0]?.quantity);
  const unconfirmed = applyOps(next, [ingredient({ ref: "ing_1", qty_text: "Foreign", provenance: "missing" })]).ledger;
  expect(unconfirmed.ingredients[0]?.quantity).toEqual(next.ingredients[0]?.quantity);

  const mention = applyOps(next, [ingredient({ ref: "ing_1", provenance: "missing" })]).ledger;
  expect(mention.ingredients[0]?.quantity).toEqual(next.ingredients[0]?.quantity);

  const correction = applyOps(malformed, [ingredient({ ref: "ing_1", provenance: "missing", qty_unclear: true })]).ledger;
  expect(correction.ingredients[0]?.quantity).toMatchObject({ amount: null, text: "", provenance: "missing" });
  expect(correction.openQuestions).toMatchObject([{ status: "open" }]);
});

test("previously saved transcript placeholders reopen the quantity question", () => {
  const old = applyOps(emptyLedger("recipe"), [ingredient({ qty_text: "Foreign", provenance: "said" })]).ledger;
  const entry = old.ingredients[0]!;
  entry.quantity = { ...entry.quantity, text: "Foreign", provenance: "said" };
  old.openQuestions[0]!.status = "answered";

  const resumed = applyOps(old, []).ledger;
  expect(resumed.ingredients[0]?.quantity).toMatchObject({ text: "", provenance: "missing" });
  expect(resumed.openQuestions).toMatchObject([{ status: "open" }]);
});

test("count fallback requires a complete count phrase for the named ingredient", () => {
  expect(countFromIngredientWords("Two capsicums.", capsicum)).toBe(2);
  expect(countFromIngredientWords("२ शिमला मिर्च", capsicum)).toBe(2);
  expect(countFromIngredientWords("चार प्याज", { en: "Onion", hi: "प्याज़" })).toBe(4);
  expect(countFromIngredientWords("डेढ प्याज़", { en: "Onion", hi: "प्याज" })).toBe(1.5);
  for (const text of ["Cooked for 2 minutes", "2 onions", "One capsicum or two", "two cups of capsicum", "step 2: capsicum"]) {
    expect(countFromIngredientWords(text, capsicum)).toBeNull();
  }
});

test("text-only measures and deliberate estimates remain as spoken", () => {
  for (const [qty_text, provenance] of [["a fistful", "said"], ["a small karchhi", "said"], ["to taste", "estimated"]]) {
    const ledger = applyOps(emptyLedger("recipe"), [ingredient({ qty_text, provenance })]).ledger;
    expect(ledger.ingredients[0]?.quantity).toMatchObject({ amount: null, unit: null, text: qty_text, provenance });
    expect(ledger.openQuestions).toEqual([]);
  }
});

test("nutrition recovers a count from quantities saved before capture normalization", () => {
  const ledger = applyOps(emptyLedger("recipe"), [ingredient({ en: "Onion", hi: "प्याज़", qty_text: "One onion" })]).ledger;
  const onion = ledger.ingredients[0]!;
  const legacy = { ...onion, quantity: { ...onion.quantity, amount: null, unit: null } };
  expect(gramsFor(legacy, byKey.get("onion")!)).toMatchObject({ basis: "household", why: expect.stringContaining("One onion") });
});

test("scribe only recovers a text-only count when the cook's words support it", () => {
  const ledger = emptyLedger("recipe");
  const op = ingredient({ qty_text: "One capsicum", provenance: "said" });
  const unsupported = applyOps(ledger, [sanitize(op, ledger, () => false)]).ledger;
  expect(unsupported.ingredients[0]?.quantity.provenance).toBe("missing");
  const supported = applyOps(ledger, [sanitize(op, ledger, (words) => words === "One capsicum")]).ledger;
  expect(supported.ingredients[0]?.quantity.amount).toBe(1);
});

const stored = (en: string, hi: string, quantity: Record<string, unknown>, optional = false) =>
  Ingredient.parse({ id: "ing_1", name: { en, hi }, quantity: { provenance: "said", ...quantity }, optional });

test("a bare number the food table cannot weigh is unclear", () => {
  for (const i of [
    stored("Amul cheese", "अमूल चीज़", { amount: 1, text: "एक अमूल" }),
    stored("Paneer", "पनीर", { amount: 200, text: "दो सौ" }),
    stored("Flour", "आटा", { amount: 3, text: "three" }),
    stored("Onion", "प्याज़", { text: "[inaudible]" }),
    stored("Cheese", "चीज़", { text: "एक अमूल" }),
    stored("Oil", "तेल", { text: "एक करछी" }),
  ]) expect({ i, unclear: unclearAmount(i) }).toEqual({ i, unclear: true });
});

test("a usable, vague, missing or unweighable amount is not nagged about", () => {
  for (const i of [
    stored("Capsicum", "शिमला मिर्च", { amount: 1, unit: "piece", text: "One capsicum" }),
    stored("Capsicum", "शिमला मिर्च", { text: "One capsicum" }),
    stored("Onion", "प्याज़", { amount: 4, text: "चार" }),
    stored("Egg", "अंडा", { text: "दो अंडे" }),
    stored("Cucumber", "खीरा", { amount: 1, unit: "piece", text: "एक" }),
    stored("Cardamom", "इलायची", { amount: 4, unit: "piece", text: "four" }),
    stored("Butter", "मक्खन", { amount: 1, unit: "piece", text: "One small piece 10 g" }),
    stored("Paneer", "पनीर", { text: "200-250 g" }),
    stored("Paneer", "पनीर", { amount: 1, unit: "packet", text: "एक पैकेट" }),
    stored("Oil", "तेल", { amount: 2, unit: "spoon", text: "दो चम्मच" }),
    stored("Peanuts", "मूंगफली", { text: "a fistful" }),
    stored("Salt", "नमक", { text: "to taste", provenance: "estimated" }),
    stored("Salt", "नमक", { text: "थोड़ा सा" }),
    stored("Cheese", "चीज़", { provenance: "missing" }),
    stored("Cheese", "चीज़", { amount: 1, text: "एक अमूल" }, true),
    stored("Water", "पानी", { amount: 1, text: "one" }),
    stored("Dragonfruit", "", { amount: 2, text: "two" }),
    stored("Dragonfruit", "", { amount: 1, unit: "crate", text: "one crate" }),
  ]) expect({ i, unclear: unclearAmount(i) }).toEqual({ i, unclear: false });
});

test("a weight named in the words is used instead of a usual amount", () => {
  const butter = byKey.get("butter")!;
  expect(gramsFor(stored("Butter", "मक्खन", { amount: 10, text: "10 ग्राम" }), butter)).toMatchObject({ range: { lo: 10, hi: 10 }, basis: "exact" });
  // The weight she gives for a piece is approximate, and the line says so.
  for (const q of [{ text: "One small piece 10 g" }, { amount: 1, unit: "piece", text: "One small piece, about 10 g" }, { amount: 10, unit: "g", text: "one small piece 10 gram" }]) {
    expect(gramsFor(stored("Butter", "मक्खन", q), butter)).toMatchObject({ range: { lo: 10, hi: 10 }, basis: "household", why: "1 small piece ≈ about 10 g" });
  }
  for (const [words, amount, why] of [["two big lumps around 45 g", 45, "2 big lumps ≈ about 45 g"], ["तीन छोटे टुकड़े लगभग ३० ग्राम", 30, "3 छोटे टुकड़े ≈ about 30 g"]] as const)
    expect(gramsFor(stored("Paneer", "पनीर", { amount, unit: "g", text: words }), byKey.get("paneer")!)).toMatchObject({ range: { lo: amount, hi: amount }, why });
  // Each or altogether? The recorded total decides, and a different total is not explained by her words.
  expect(gramsFor(stored("Paneer", "पनीर", { amount: 200, unit: "g", text: "two packets of 100 g" }), byKey.get("paneer")!).why).toBe("200 g");
  // A part or a multiple of a named weight is never counted as that weight.
  for (const q of [{ amount: 0.5, unit: "packet", text: "half a 500 g packet" }, { text: "आधा पैकेट 200 ग्राम वाला" }, { text: "500 ग्राम का आधा" }, { amount: 2, unit: "packet", text: "200 g each" }])
    expect(gramsFor(stored("Paneer", "पनीर", q), byKey.get("paneer")!).range).toBeNull();
  // 250 grams of onion, never 250 onions.
  expect(gramsFor(stored("Onion", "प्याज़", { amount: 250, text: "२५० ग्राम" }), byKey.get("onion")!).range).toEqual({ lo: 250, hi: 250 });
  // What was recorded as a number and unit stays in charge.
  expect(gramsFor(stored("Butter", "मक्खन", { amount: 20, unit: "g", text: "10 g" }), butter).range).toEqual({ lo: 20, hi: 20 });

  expect(measureFromWords("200 ml")).toEqual({ amount: 200, unit: "ml" });
  expect(measureFromWords("आधा किलो")).toEqual({ amount: 0.5, unit: "kg" });
  expect(measureFromWords("२ चम्मच")).toEqual({ amount: 2, unit: "spoon" });
  for (const text of ["2 packets of 100 g", "200-250 g", "1 to 2 kg", "1/2 kg", "hundred and ten grams", "2 eggs", "a big lump"]) expect(measureFromWords(text)).toBeNull();
});

test("a line naming two foods does not count its stated weight twice", () => {
  const ledger = emptyLedger("recipe");
  for (const q of [{ amount: 10, text: "10 g" }, { text: "10 g" }, { amount: 10, unit: "g", text: "10 g" }]) {
    ledger.ingredients = [stored("Salt and sugar", "", q)];
    expect(nutritionOfLedger(ledger).items[0]?.grams).toEqual({ lo: 10, hi: 10 });
  }
});

test("qty_unclear tolerates bad values and reopens a question the cook had declined", () => {
  expect(ingredient({ qty_unclear: "maybe" }).qty_unclear).toBeNull();

  const first = applyOps(emptyLedger("recipe"), [ingredient({ provenance: "missing", qty_unclear: true })]).ledger;
  expect(first.openQuestions).toMatchObject([{ refId: "ing_1", status: "open" }]);
  first.openQuestions[0]!.status = "dismissed";
  expect(applyOps(first, [ingredient({ ref: "ing_1", provenance: "missing" })]).ledger.openQuestions[0]?.status).toBe("dismissed");
  expect(applyOps(first, [ingredient({ ref: "ing_1", provenance: "missing", qty_unclear: true })]).ledger.openQuestions[0]?.status).toBe("open");

  // Her own approximation is an answer, not a misunderstanding.
  const vague = applyOps(first, [ingredient({ ref: "ing_1", qty_text: "थोड़ा सा", provenance: "estimated", qty_unclear: true })]).ledger;
  expect(vague.ingredients[0]?.quantity).toMatchObject({ text: "थोड़ा सा", provenance: "estimated" });
});

test("a partial quantity update keeps the rest of the amount", () => {
  const base = applyOps(emptyLedger("recipe"), [ingredient({ amount: 2, unit: "spoon", qty_text: "दो चम्मच", provenance: "said" })]).ledger;
  const unit = applyOps(base, [ingredient({ ref: "ing_1", unit: "tbsp" })]).ledger;
  expect(unit.ingredients[0]?.quantity).toMatchObject({ amount: 2, unit: "tbsp", provenance: "said" });
  const repeated = applyOps(base, [ingredient({ ref: "ing_1", qty_text: "दो चम्मच", provenance: "said" })]).ledger;
  expect(repeated.ingredients[0]?.quantity).toMatchObject({ amount: 2, unit: "spoon" });
  const placeholder = applyOps(base, [ingredient({ ref: "ing_1", amount: 4, unit: "piece", qty_text: "Foreign", provenance: "said" })]).ledger;
  expect(placeholder.ingredients[0]?.quantity).toMatchObject({ amount: 4, unit: "piece", text: "", provenance: "said" });
});

test("the scribe cannot reset an amount or change its unit on its own", () => {
  const base = applyOps(emptyLedger("recipe"), [ingredient({ amount: 2, unit: "spoon", qty_text: "दो चम्मच", provenance: "said" })]).ledger;
  const ops = [ingredient({ ref: "ing_1", provenance: "missing", qty_unclear: true }), ingredient({ ref: "ing_1", unit: "cup" })];
  const after = applyOps(base, ops.map((op) => sanitize(op, base, () => false))).ledger;
  expect(after.ingredients[0]?.quantity).toEqual(base.ingredients[0]?.quantity);
});

test("a later cooking step tells when meat is done, unless it cooks something else", () => {
  const cooked = (later: Record<string, unknown>) => {
    const ledger = emptyLedger("recipe");
    ledger.ingredients = [stored("Chicken", "चिकन", { amount: 500, unit: "g", text: "500 g" }), { ...stored("Water", "पानी", { amount: 1, unit: "cup", text: "1 cup" }), id: "ing_2" }, { ...stored("Rice", "चावल", { amount: 1, unit: "cup", text: "1 cup" }), id: "ing_3" }];
    ledger.steps = [
      { id: "step_1", order: 1, action: { en: "Add the chicken to the masala", hi: "" }, ingredientIds: ["ing_1"] },
      { id: "step_2", order: 2, action: { en: "Stir well", hi: "" } },
      { id: "step_3", order: 3, durationSec: 1200, durationProvenance: "said", ...later },
    ].map((s) => Step.parse(s));
    return !kitchenSense(ledger, { final: true }).some((c) => c.id === "meat-done:ing_1");
  };
  expect(cooked({ action: { en: "Add water and simmer", hi: "" }, ingredientIds: ["ing_2"] })).toBe(true);
  expect(cooked({ action: { en: "Boil the rice", hi: "" }, ingredientIds: ["ing_3"] })).toBe(false);
  expect(cooked({ action: { en: "", hi: "सलाद पतला काट लें" } })).toBe(false);
});
