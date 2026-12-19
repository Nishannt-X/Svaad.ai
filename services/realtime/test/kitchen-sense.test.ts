import { describe, expect, test } from "bun:test";
import { emptyLedger, RecipeLedger, type Ingredient, type Step } from "@svaad/contracts";
import { applyChecks, checkQuestionId, finalKitchenSense, kitchenSense, modelChecks, type Check } from "../src/brain/kitchen-sense";
import { syncOpenQuestions } from "../src/brain/ledger-ops";
import { ledgerForPrompt } from "../src/brain/prompt";

import { cookingWithoutEnd } from "@svaad/contracts/kitchen-sense";

const now = "2026-12-18T00:00:00.000Z";

function ingredient(id: string, en: string, hi: string, amount: number | null, unit: string | null, text = "", provenance: Ingredient["quantity"]["provenance"] = "said"): Ingredient {
  return { id, name: { en, hi }, quantity: { amount, unit, text: text || (amount != null ? `${amount} ${unit ?? ""}`.trim() : ""), provenance, note: null }, prep: null, optional: false };
}

function step(id: string, order: number, en: string, o: Partial<Step> = {}): Step {
  return { id, order, action: { en, hi: "" }, ingredientIds: [], utensilIds: [], durationSec: null, durationText: null, durationProvenance: "missing", heat: null, sensoryCues: [], photos: [], tips: [], startedAt: null, cueAt: null, timedSec: null, ...o };
}

function recipe(ingredients: Ingredient[], steps: Step[] = [], servings: number | null = 4, extra: Partial<RecipeLedger> = {}): RecipeLedger {
  const l = emptyLedger("r1", now);
  return RecipeLedger.parse({ ...l, version: 1, dish: { name: { en: "Test dish", hi: "" } }, servings: servings == null ? {} : { count: servings, text: String(servings), provenance: "said" }, ingredients, steps, ...extra });
}

/** A sane everyday dal: nothing should fire on it, live or final. */
function saneDal(): RecipeLedger {
  return recipe(
    [
      ingredient("ing_1", "Toor dal", "तूर दाल", 1, "katori"),
      ingredient("ing_2", "Salt", "नमक", 1, "tsp"),
      ingredient("ing_3", "Turmeric", "हल्दी", 0.5, "tsp"),
      ingredient("ing_4", "Ghee", "घी", 2, "tbsp"),
      ingredient("ing_5", "Cumin", "जीरा", 1, "tsp"),
      ingredient("ing_6", "Water", "पानी", 3, "cup"),
      ingredient("ing_7", "Hing", "हींग", 1, "pinch"),
    ],
    [
      step("step_1", 1, "Pressure cook the dal with salt, turmeric and water for 3 whistles", { ingredientIds: ["ing_1", "ing_2", "ing_3", "ing_6"], durationText: "3 whistles" }),
      step("step_2", 2, "Heat ghee, add cumin and hing, pour over the dal", { ingredientIds: ["ing_4", "ing_5", "ing_7"], durationSec: 60, durationProvenance: "said", heat: "medium" }),
    ],
  );
}

const ids = (cs: Check[]) => cs.map((c) => c.id);

describe("kitchen sense: a sane recipe", () => {
  test("nothing fires on an everyday dal, live or final", () => {
    expect(kitchenSense(saneDal())).toEqual([]);
    expect(kitchenSense(saneDal(), { final: true })).toEqual([]);
  });

  test("vague and missing amounts are never judged", () => {
    const l = recipe([ingredient("ing_1", "Salt", "नमक", null, null, "swaad anusaar", "estimated"), ingredient("ing_2", "Oil", "तेल", null, null, "", "missing")]);
    expect(kitchenSense(l, { final: true })).toEqual([]);
  });
});

describe("kitchen sense: amounts", () => {
  test("3 kg of salt for 4 is asked about; 1 tsp is not", () => {
    const l = recipe([ingredient("ing_1", "Salt", "नमक", 3, "kg", "teen kilo")]);
    const c = kitchenSense(l);
    expect(ids(c)).toEqual(["amount-high:ing_1"]);
    expect(c[0]!.severity).toBe("ask");
    expect(c[0]!.refId).toBe("ing_1");
    expect(c[0]!.text.hi).toMatch(/[ऀ-ॿ]/);
    expect(c[0]!.text.en).toContain("teen kilo");
    expect(c[0]!.why).toMatch(/salt/i);
  });

  test("a spice over a tablespoon a serving fires; the same for a big batch does not", () => {
    expect(ids(kitchenSense(recipe([ingredient("ing_1", "Turmeric", "हल्दी", 10, "tbsp")], [], 2)))).toEqual(["amount-high:ing_1"]);
    expect(kitchenSense(recipe([ingredient("ing_1", "Turmeric", "हल्दी", 10, "tbsp")], [], 20))).toEqual([]);
  });

  test("oil over 60 g a serving fires, unless something is deep fried", () => {
    const oil = ingredient("ing_1", "Oil", "तेल", 1, "l");
    expect(ids(kitchenSense(recipe([oil], [], 4)))).toEqual(["amount-high:ing_1"]);
    expect(kitchenSense(recipe([oil], [step("step_1", 1, "Deep fry the pakoras in batches")], 4))).toEqual([]);
  });

  test("extreme sugar fires", () => {
    expect(ids(kitchenSense(recipe([ingredient("ing_1", "Sugar", "चीनी", 2, "kg")], [], 2)))).toEqual(["amount-high:ing_1"]);
  });

  test("unknown servings: only absurd amounts trip (scaled as if it fed ten)", () => {
    expect(kitchenSense(recipe([ingredient("ing_1", "Salt", "नमक", 3, "tbsp")], [], null))).toEqual([]);
    expect(ids(kitchenSense(recipe([ingredient("ing_1", "Salt", "नमक", 3, "kg")], [], null)))).toEqual(["amount-high:ing_1"]);
  });

  test("zero or negative amounts are asked about", () => {
    expect(ids(kitchenSense(recipe([ingredient("ing_1", "Milk", "दूध", 0, "cup")])))).toEqual(["amount-zero:ing_1"]);
    expect(ids(kitchenSense(recipe([ingredient("ing_1", "Milk", "दूध", -1, "cup")])))).toEqual(["amount-zero:ing_1"]);
  });

  test("a unit a pinch-sized spice cannot come in fires once (not also as too much)", () => {
    expect(ids(kitchenSense(recipe([ingredient("ing_1", "Cumin", "जीरा", 1, "kg")])))).toEqual(["unit-misfit:ing_1"]);
    expect(ids(kitchenSense(recipe([ingredient("ing_1", "Hing", "हींग", 1, "cup")], [], 50)))).toEqual(["unit-misfit:ing_1"]);
    expect(kitchenSense(recipe([ingredient("ing_1", "Hing", "हींग", 1, "pinch")]))).toEqual([]);
  });

  test("total food per serving: too much fires", () => {
    const l = recipe([ingredient("ing_1", "Potato", "आलू", 5, "kg"), ingredient("ing_2", "Onion", "प्याज़", 2, "kg")], [], 2);
    expect(ids(kitchenSense(l))).toContain("total-high");
  });

  test("total food per serving: too little fires only when every amount is weighed", () => {
    const tiny = [ingredient("ing_1", "Moong dal", "मूंग दाल", 1, "tbsp"), ingredient("ing_2", "Salt", "नमक", 1, "pinch")];
    expect(ids(kitchenSense(recipe(tiny, [], 6)))).toEqual(["total-low"]);
    expect(kitchenSense(recipe([...tiny, ingredient("ing_3", "Secret family mix", "", 2, "katori")], [], 6))).toEqual([]);
    expect(kitchenSense(recipe([...tiny, ingredient("ing_3", "Water", "पानी", 2, "glass")], [], 6))).toEqual([]);
  });
});

describe("kitchen sense: steps", () => {
  test("deep frying for an hour fires; for 5 minutes does not", () => {
    const fry = (sec: number) => recipe([], [step("step_1", 1, "Deep fry the puris", { durationSec: sec, durationProvenance: "said" })]);
    expect(ids(kitchenSense(fry(3600)))).toEqual(["fry-long:step_1"]);
    expect(kitchenSense(fry(300))).toEqual([]);
  });

  test("more than 15 cooker whistles fires", () => {
    expect(ids(kitchenSense(recipe([], [step("step_1", 1, "Pressure cook", { durationText: "40 whistles" })])))).toEqual(["whistles:step_1"]);
    expect(kitchenSense(recipe([], [step("step_1", 1, "Pressure cook", { durationText: "6 सीटी" })]))).toEqual([]);
  });

  test("a step over 6 hours fires, unless soaking or setting", () => {
    expect(ids(kitchenSense(recipe([], [step("step_1", 1, "Simmer the nihari", { durationSec: 8 * 3600, durationProvenance: "said" })])))).toEqual(["step-long:step_1"]);
    expect(kitchenSense(recipe([], [step("step_1", 1, "Soak the rajma overnight", { durationSec: 10 * 3600, durationProvenance: "said" })]))).toEqual([]);
  });

  test("high heat for over 45 minutes fires", () => {
    expect(ids(kitchenSense(recipe([], [step("step_1", 1, "Cook the onions", { durationSec: 3600, durationProvenance: "said", heat: "high" })])))).toEqual(["high-heat-long:step_1"]);
    expect(kitchenSense(recipe([], [step("step_1", 1, "Cook the onions", { durationSec: 3600, durationProvenance: "said", heat: "low" })]))).toEqual([]);
  });

  test("a zero duration fires", () => {
    expect(ids(kitchenSense(recipe([], [step("step_1", 1, "Boil", { durationSec: 0, durationProvenance: "said" })])))).toEqual(["duration-zero:step_1"]);
  });

  test("a step that uses an ingredient not in the list is a note", () => {
    const c = kitchenSense(recipe([ingredient("ing_1", "Rice", "चावल", 1, "cup")], [step("step_1", 1, "Add it", { ingredientIds: ["ing_1", "ing_9"] })]));
    expect(ids(c)).toEqual(["step-unknown-ingredient:step_1"]);
    expect(c[0]!.severity).toBe("note");
  });

  test("an ingredient no step uses is a final note, only when steps link ingredients", () => {
    const l = recipe([ingredient("ing_1", "Paneer", "पनीर", 200, "g"), ingredient("ing_2", "Peas", "मटर", 1, "cup")], [step("step_1", 1, "Cook the paneer", { ingredientIds: ["ing_1"] })]);
    expect(kitchenSense(l)).toEqual([]);
    expect(ids(kitchenSense(l, { final: true }))).toEqual(["unused:ing_2"]);
    const unlinked = recipe(l.ingredients, [step("step_1", 1, "Cook everything")]);
    expect(kitchenSense(unlinked, { final: true })).toEqual([]);
  });
});

describe("kitchen sense: food safety", () => {
  const rajma = ingredient("ing_1", "Rajma", "राजमा", 1, "cup");

  test("dried rajma boiled only 5 minutes fires live", () => {
    const l = recipe([rajma], [step("step_1", 1, "Boil the rajma", { ingredientIds: ["ing_1"], durationSec: 300, durationProvenance: "said" })]);
    expect(ids(kitchenSense(l))).toEqual(["rajma-boil:ing_1"]);
  });

  test("pressure-cooked or hard-boiled rajma passes", () => {
    expect(kitchenSense(recipe([rajma], [step("step_1", 1, "Pressure cook the rajma for 6 whistles", { ingredientIds: ["ing_1"] })]), { final: true })).toEqual([]);
    expect(kitchenSense(recipe([rajma], [step("step_1", 1, "Boil the rajma", { ingredientIds: ["ing_1"], durationSec: 1800, durationProvenance: "said" })]), { final: true })).toEqual([]);
  });

  test("rajma with no boiling step at all fires only at the end; canned rajma never", () => {
    const l = recipe([rajma], [step("step_1", 1, "Add the rajma to the masala", { ingredientIds: ["ing_1"] })]);
    expect(kitchenSense(l)).toEqual([]);
    expect(ids(kitchenSense(l, { final: true }))).toEqual(["rajma-boil:ing_1"]);
    const canned = recipe([ingredient("ing_1", "Canned rajma", "", 1, "cup")], l.steps);
    expect(kitchenSense(canned, { final: true })).toEqual([]);
  });

  test("chicken with no time and no sign of done fires at the end", () => {
    const l = recipe([ingredient("ing_1", "Chicken", "चिकन", 500, "g")], [step("step_1", 1, "Add the chicken to the masala", { ingredientIds: ["ing_1"] })]);
    expect(kitchenSense(l)).toEqual([]);
    expect(ids(kitchenSense(l, { final: true }))).toEqual(["meat-done:ing_1"]);
    const told = recipe(l.ingredients, [step("step_1", 1, "Cook the chicken until the juices run clear", { ingredientIds: ["ing_1"], sensoryCues: [{ en: "juices run clear", hi: "" }] })]);
    expect(kitchenSense(told, { final: true })).toEqual([]);
  });

  test("leftover rice kept warm for hours fires; kept in the fridge does not", () => {
    const warm = recipe([ingredient("ing_1", "Rice", "चावल", 2, "cup")], [step("step_1", 1, "Cook the rice", { durationSec: 900, durationProvenance: "said", tips: [{ en: "Keep the leftover rice warm on the stove for hours", hi: "" }] })]);
    expect(ids(kitchenSense(warm))).toEqual(["rice-kept-warm"]);
    const cold = recipe(warm.ingredients, [step("step_1", 1, "Cook the rice", { durationSec: 900, durationProvenance: "said", tips: [{ en: "Cool the leftover rice and keep it in the fridge overnight", hi: "" }] })]);
    expect(kitchenSense(cold)).toEqual([]);
  });
});

describe("kitchen sense in the ledger", () => {
  const salty = () => recipe([ingredient("ing_1", "Salt", "नमक", 3, "kg")]);

  test("a check becomes one open question and is never added twice", () => {
    const l = salty();
    const a = applyChecks(l, kitchenSense(l));
    expect(a.added.length).toBe(1);
    const q = a.ledger.openQuestions.find((x) => x.id === checkQuestionId(a.added[0]!))!;
    expect(q).toMatchObject({ status: "open", about: "ingredient", refId: "ing_1", check: { severity: "ask", source: "rules" } });
    const again = applyChecks(a.ledger, kitchenSense(a.ledger));
    expect(again.added).toEqual([]);
    expect(again.ledger.openQuestions.length).toBe(1);
  });

  test("once answered or skipped, it is never asked again", () => {
    const l = salty();
    const a = applyChecks(l, kitchenSense(l));
    a.ledger.openQuestions[0]!.status = "dismissed";
    expect(applyChecks(a.ledger, kitchenSense(a.ledger)).added).toEqual([]);
  });

  test("not added while another question about the same item is open", () => {
    const l = salty();
    l.openQuestions.push({ id: "q_1", about: "ingredient", refId: "ing_1", question: { en: "How much salt?", hi: "" }, status: "asked", askedCount: 1 });
    expect(applyChecks(l, kitchenSense(l)).added).toEqual([]);
  });

  test("closed when the cook fixes the amount; the checker never changes it", () => {
    const l = salty();
    const a = applyChecks(l, kitchenSense(l));
    expect(a.ledger.ingredients[0]!.quantity.amount).toBe(3);
    a.ledger.ingredients[0]!.quantity = { ...a.ledger.ingredients[0]!.quantity, amount: 1, unit: "tsp", text: "1 tsp" };
    const b = applyChecks(a.ledger, kitchenSense(a.ledger));
    expect(b.resolved).toEqual([checkQuestionId({ id: "amount-high:ing_1" })]);
    expect(b.ledger.openQuestions[0]!.status).toBe("answered");
  });

  test("the missing-amount sync leaves kitchen-sense doubts alone", () => {
    const a = applyChecks(salty(), kitchenSense(salty()));
    syncOpenQuestions(a.ledger);
    expect(a.ledger.openQuestions[0]!.status).toBe("open");
  });

  test("live, only 'ask' checks are added; notes stay out of the spoken prompt", () => {
    const l = recipe([ingredient("ing_1", "Rice", "चावल", 1, "cup")], [step("step_1", 1, "Add it", { ingredientIds: ["ing_1", "ing_9"] })]);
    expect(applyChecks(l, kitchenSense(l), { severities: ["ask"] }).added).toEqual([]);
    const withNote = applyChecks(l, kitchenSense(l)).ledger;
    expect(withNote.openQuestions.length).toBe(1);
    expect(ledgerForPrompt(withNote)).not.toContain("not in the ingredients");
  });

  test("the check survives the ledger schema round trip", () => {
    const a = applyChecks(salty(), kitchenSense(salty()));
    expect(RecipeLedger.parse(JSON.parse(JSON.stringify(a.ledger))).openQuestions[0]!.check?.why).toMatch(/salt/i);
  });
});

describe("kitchen sense: the model pass", () => {
  const fake = (json: unknown) => (async () => ({ raw: "", json, firstTokenMs: 1, sayMs: null, totalMs: 1 })) as any;
  const l = saneDal();

  test("keeps valid questions as review notes and drops any with a number", async () => {
    const out = await modelChecks(l, [], {
      call: fake({
        doubts: [
          { ref: "step_2", about: "step", en: "Does the tadka go on before serving?", hi: "क्या तड़का परोसने से पहले डालते हैं?", why: "The order of the tadka is unclear." },
          { ref: "ing_2", about: "ingredient", en: "Should it be 2 tsp of salt?", hi: "क्या नमक 2 चम्मच होना चाहिए?", why: "Suggests an amount." },
          { ref: "nope", about: "other", en: "Is the dal washed first?", hi: "क्या दाल पहले धोते हैं?", why: "Washing is not mentioned." },
          { en: "bad" },
        ],
      }),
    });
    expect(out.map((c) => c.refId)).toEqual(["step_2", null]);
    expect(out.every((c) => c.severity === "note" && !/\d/.test(c.text.en))).toBe(true);
  });

  test("a failed or malformed call adds nothing", async () => {
    expect(await modelChecks(l, [], { call: (async () => { throw new Error("boom"); }) as any })).toEqual([]);
    expect(await modelChecks(l, [], { call: fake({ doubts: "nope" }) })).toEqual([]);
  });

  test("the final pass adds rules and model doubts once, and returns null when nothing is new", async () => {
    const salty = recipe([ingredient("ing_1", "Salt", "नमक", 3, "kg"), ingredient("ing_2", "Rice", "चावल", 1, "cup")], [step("step_1", 1, "Cook the rice", { ingredientIds: ["ing_1", "ing_2"], durationSec: 900, durationProvenance: "said" })]);
    const call = fake({ doubts: [{ ref: "step_1", about: "step", en: "Is the rice washed first?", hi: "क्या चावल पहले धोते हैं?", why: "Washing is not mentioned." }] });
    const res = (await finalKitchenSense(salty, { call }))!;
    expect(res.ledger.version).toBe(salty.version + 1);
    expect(res.added.map((c) => c.id).sort()).toEqual(["amount-high:ing_1", "model-step_1-is-the-rice-washed-first"]);
    expect(res.ledger.openQuestions.find((q) => q.refId === "step_1")?.check?.source).toBe("model");
    expect(await finalKitchenSense(res.ledger, { call })).toBeNull();
  });
});

test("only cooking tells when eggs or meat are done, not beating or marinating them", () => {
  const eggs = ingredient("ing_1", "Eggs", "अंडे", 3, "piece");
  const chicken = ingredient("ing_1", "Chicken", "चिकन", 500, "g");
  const tomato = ingredient("ing_2", "Tomato", "टमाटर", 2, "piece");
  const rice = ingredient("ing_2", "Rice", "चावल", 1, "cup");
  const uses = (...ingredientIds: string[]) => ({ ingredientIds });
  const asks = (l: RecipeLedger) => ids(kitchenSense(l, { final: true })).includes("meat-done:ing_1");

  expect(asks(recipe([eggs], [step("step_1", 1, "Beat the eggs until fluffy", uses("ing_1")), step("step_2", 2, "Pour the eggs into the pan and flip", uses("ing_1"))]))).toBe(true);
  expect(asks(recipe([eggs], [step("step_1", 1, "Marinate the egg for 30 minutes, then cook it", uses("ing_1"))]))).toBe(true);
  expect(asks(recipe([chicken, rice], [step("step_1", 1, "Fry the chicken", uses("ing_1")), step("step_2", 2, "Boil the rice for 10 minutes", uses("ing_2"))]))).toBe(true);

  expect(asks(recipe([eggs], [step("step_1", 1, "Cook the eggs until the edges turn golden", uses("ing_1"))]))).toBe(false);
  expect(asks(recipe([chicken, tomato], [step("step_1", 1, "Add the chicken", uses("ing_1")), step("step_2", 2, "Add the tomato and simmer", { ...uses("ing_2"), durationSec: 1200 })]))).toBe(false);
});

test("a cooking step is recognised in either language, and a frying pan is not one", () => {
  for (const en of ["Sauté the onions", "Keep frying the onions", "Bake it"]) expect({ en, open: cookingWithoutEnd(step("step_1", 1, en)) }).toEqual({ en, open: true });
  for (const hi of ["प्याज़ पकाइए", "प्याज़ पकाओ", "प्याज़ पका दो"]) expect({ hi, open: cookingWithoutEnd(step("step_1", 1, "", { action: { en: "", hi } })) }).toEqual({ hi, open: true });
  for (const en of ["Add it to the fry pan", "Slice the boiled eggs", "Heat the cooking oil"]) expect({ en, open: cookingWithoutEnd(step("step_1", 1, en)) }).toEqual({ en, open: false });
});
