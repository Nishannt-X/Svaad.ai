import { describe, expect, test } from "bun:test";
import { emptyLedger, Step, type RecipeLedger } from "@svaad/contracts";
import { applyOps } from "../src/brain/ledger-ops";
import { byKey, computeNutrition, FOODS, gramsFor, healthTags, matchByName, measureFromWords, nutritionOfLedger, summarize, swapsForStep } from "@svaad/contracts/health";
import { mapFoods, nutritionFor } from "../src/health/service";
import { recipeForGuide } from "../src/brain/guide";
import { DISHES, matchDish, referenceFor } from "@svaad/contracts/health/dishes";

const ing = (o: Record<string, unknown>) => ({ op: "ingredient", ref: null, hi: null, en: null, amount: null, unit: null, qty_text: null, provenance: null, qty_note: null, prep_hi: null, prep_en: null, optional: null, ...o }) as any;
const one = (o: Record<string, unknown>) => applyOps(emptyLedger("r"), [ing(o)]).ledger.ingredients[0]!;

describe("which food an ingredient is", () => {
  test("the most specific name wins, in English, Hinglish or Hindi", () => {
    expect(matchByName({ en: "Mustard oil", hi: "" })).toBe("mustard_oil");
    expect(matchByName({ en: "Chopped onions", hi: "" })).toBe("onion");
    expect(matchByName({ en: "", hi: "हल्दी पाउडर" })).toBe("turmeric");
    expect(matchByName({ en: "Maggi masala", hi: "" })).toBe("maggi_masala");
    expect(matchByName({ en: "Red chilli powder", hi: "लाल मिर्च" })).toBe("red_chilli");
    expect(matchByName({ en: "Bell pepper", hi: "" })).toBe("capsicum");
    expect(matchByName({ en: "hari mirch", hi: "" })).toBe("green_chilli");
    expect(matchByName({ en: "Kadi patta", hi: "" })).toBe("curry_leaves");
    expect(matchByName({ en: "Tomatoes", hi: "" })).toBe("tomato");
    expect(matchByName({ en: "Secret family mix", hi: "" })).toBeNull();
  });

  test("Indian foods come from IFCT 2017, the rest from USDA", () => {
    expect(byKey.get("paneer")!.source.db).toBe("IFCT 2017");
    expect(byKey.get("toor_dal")!.source.db).toBe("IFCT 2017");
    expect(byKey.get("salt")!.source.db).toBe("USDA SR Legacy");
  });
});

describe("grams from home measures", () => {
  test("a katori of dal is a range, from the katori's size", () => {
    const g = gramsFor(one({ en: "Toor dal", amount: 1, unit: "katori", qty_text: "एक कटोरी", provenance: "said" }), byKey.get("toor_dal")!);
    expect(g.range).not.toBeNull();
    const d = byKey.get("toor_dal")!.gPerMl!;
    expect(g.range!.lo).toBeCloseTo(120 * d, 1);
    expect(g.range!.hi).toBeCloseTo(200 * d, 1);
    expect("basis" in g && g.basis).toBe("household");
  });

  test("a chammach with no size runs from a teaspoon to a heaped tablespoon", () => {
    const g = gramsFor(one({ en: "Ghee", amount: 2, unit: "spoon", qty_text: "दो चम्मच", provenance: "said" }), byKey.get("ghee")!);
    expect(g.range!.lo).toBeCloseTo(2 * 5 * 0.91, 1);
    expect(g.range!.hi).toBeGreaterThan(2 * 15 * 0.91);
  });

  test("salt to taste gets a usual range, said plainly", () => {
    const g = gramsFor(one({ en: "Salt", qty_text: "स्वाद अनुसार", provenance: "estimated" }), byKey.get("salt")!);
    expect(g.range).toEqual({ lo: 3, hi: 9 });
    expect("basis" in g && g.basis).toBe("typical");
    expect(g.why).toContain("स्वाद अनुसार");
  });

  test("an amount never given is left out, not guessed", () => {
    const g = gramsFor(one({ en: "Toor dal", provenance: "missing" }), byKey.get("toor_dal")!);
    expect(g.range).toBeNull();
    expect(g.why).toContain("never given");
  });

  test("an estimate is widened, a camera reading a little", () => {
    const said = gramsFor(one({ en: "Oil", amount: 2, unit: "tbsp", provenance: "said" }), byKey.get("oil")!).range!;
    const est = gramsFor(one({ en: "Oil", amount: 2, unit: "tbsp", provenance: "estimated" }), byKey.get("oil")!).range!;
    const seen = gramsFor(one({ en: "Oil", amount: 2, unit: "tbsp", provenance: "seen" }), byKey.get("oil")!).range!;
    expect(est.lo).toBeLessThan(seen.lo);
    expect(seen.lo).toBeLessThan(said.lo);
    expect(est.hi).toBeGreaterThan(seen.hi);
  });
});

function dal(): RecipeLedger {
  const l = applyOps(emptyLedger("r"), [
    ing({ en: "Toor dal", hi: "अरहर दाल", amount: 1, unit: "cup", provenance: "said" }),
    ing({ en: "Ghee", hi: "घी", amount: 2, unit: "tbsp", provenance: "said" }),
    ing({ en: "Salt", hi: "नमक", qty_text: "स्वाद अनुसार", provenance: "estimated" }),
    ing({ en: "Water", hi: "पानी", amount: 3, unit: "cup", provenance: "said" }),
    ing({ en: "Hing", hi: "हींग", amount: 1, unit: "pinch", provenance: "said" }),
    ing({ en: "Nani secret mix", hi: "", provenance: "missing" }),
  ]).ledger;
  return l;
}

describe("nutrition for a recipe", () => {
  test("whole dish is the sum of its ingredients; servings divide it", () => {
    const l = dal();
    const foods = new Map(l.ingredients.map((i) => [i.id, matchByName(i.name)]));
    const whole = computeNutrition(l, foods);
    expect(whole.servings).toBeNull();
    expect(whole.highlights[0]!.text.en).toContain("whole dish");
    const kcal = whole.items.reduce((s, i) => s + (i.kcal?.lo ?? 0), 0);
    expect(Math.abs(kcal - whole.whole.kcal.lo)).toBeLessThan(3);

    l.servings = { count: 4, text: "4 log", provenance: "said" };
    const per = computeNutrition(l, foods);
    expect(per.servings).toEqual({ lo: 4, hi: 4 });
    expect(Math.abs(per.perServing.kcal.lo - per.whole.kcal.lo / 4)).toBeLessThanOrEqual(1);
    expect(per.perServing.protein.lo).toBeGreaterThan(8);
    const left = per.items.find((i) => i.name.en === "Nani secret mix")!;
    expect(left.basis).toBe("none");
    expect(per.items.find((i) => i.name.en === "Salt")!.basis).toBe("typical");
    expect(per.confidence).not.toBe("good");
  });

  test("a range of servings widens the per-serving range", () => {
    const l = dal();
    l.servings = { count: null, text: "4-5 log", provenance: "said" };
    const n = computeNutrition(l, new Map(l.ingredients.map((i) => [i.id, matchByName(i.name)])));
    expect(n.servings).toEqual({ lo: 4, hi: 5 });
    expect(Math.abs(n.perServing.kcal.lo - n.whole.kcal.lo / 5)).toBeLessThanOrEqual(1);
    expect(Math.abs(n.perServing.kcal.hi - n.whole.kcal.hi / 4)).toBeLessThanOrEqual(1);
  });

  test("lots of ghee flags saturated fat and offers a lighter swap", () => {
    const l = applyOps(emptyLedger("r"), [
      ing({ en: "Ghee", amount: 1, unit: "cup", provenance: "said" }),
      ing({ en: "Atta", amount: 2, unit: "cup", provenance: "said" }),
      ing({ en: "Sugar", amount: 1, unit: "cup", provenance: "said" }),
    ]).ledger;
    l.servings = { count: 6, text: null, provenance: "said" };
    const n = computeNutrition(l, new Map(l.ingredients.map((i) => [i.id, matchByName(i.name)])));
    expect(n.highlights.some((h) => h.kind === "watch" && /Saturated/.test(h.text.en))).toBe(true);
    expect(n.swaps.some((s) => /ghee/.test(s.en))).toBe(true);
    expect(n.swaps.some((s) => /sugar/.test(s.en))).toBe(true);
    expect(n.swaps.every((s) => s.hi.length > 0)).toBe(true);
  });
});

describe("matching and keeping", () => {
  const memFiles = () => {
    const m = new Map<string, Uint8Array>();
    return { m, get: async (k: string) => m.get(k) ?? null, put: async (k: string, b: Uint8Array) => void m.set(k, b) };
  };

  test("the model is asked only about names the table cannot settle, and only once", async () => {
    const l = dal();
    const files = memFiles();
    let asked: string[] = [];
    const pick = async (names: { id: string; en: string }[]) => {
      asked.push(...names.map((n) => n.en));
      return Object.fromEntries(names.map((n) => [n.id, n.en === "Nani secret mix" ? "garam_masala" : null]));
    };
    const a = await nutritionFor(files, "r", l, pick);
    expect(asked).toEqual(["Nani secret mix"]);
    expect(a.items.find((i) => i.name.en === "Nani secret mix")!.food).toMatch(/garam masala/i);

    asked = [];
    l.version += 1;
    const b = await nutritionFor(files, "r", l, pick);
    expect(asked).toEqual([]);
    expect(b.version).toBe(l.version);
  });

  test("a model the service cannot reach leaves the names open and keeps nothing", async () => {
    const l = dal();
    const files = memFiles();
    const r = await mapFoods(l, {}, async () => {
      throw new Error("throttled");
    });
    expect(r.settled).toBe(false);
    const n = await nutritionFor(files, "r", l, async () => {
      throw new Error("throttled");
    });
    expect(n.items.find((i) => i.name.en === "Nani secret mix")!.basis).toBe("none");
    expect(files.m.size).toBe(0);
  });

  test("a model answer outside the table is ignored", async () => {
    const l = dal();
    const r = await mapFoods(l, {}, async (names) => Object.fromEntries(names.map((n) => [n.id, "unicorn_dust"])));
    expect([...r.foods.values()].filter((v) => v === "unicorn_dust")).toHaveLength(0);
  });
});

test("raw mango is not ripe mango", () => {
  expect(matchByName({ en: "Raw mango", hi: "कच्ची कैरी" })).toBe("raw_mango");
  expect(matchByName({ en: "Mango", hi: "आम" })).toBe("mango");
});

describe("home measures in words", () => {
  test("a fistful, mutthi bhar, do chammach and a lemon-sized ball are read; vague words are not", () => {
    expect(measureFromWords("a fistful")).toEqual({ amount: 1, unit: "handful" });
    expect(measureFromWords("mutthi bhar")).toEqual({ amount: 1, unit: "handful" });
    expect(measureFromWords("do chammach")).toEqual({ amount: 2, unit: "spoon" });
    expect(measureFromWords("आधा कटोरी")).toEqual({ amount: 0.5, unit: "katori" });
    expect(measureFromWords("chhota chammach")).toEqual({ amount: 1, unit: "tsp" });
    expect(measureFromWords("a small lemon-sized ball")).toMatchObject({ grams: { lo: 15, hi: 25 } });
    expect(measureFromWords("jitna ghar mein ho")).toBeNull();
    expect(measureFromWords("swaad anusaar")).toBeNull();
  });

  test("an amount in words is counted, widened like an estimate", () => {
    const g = gramsFor(one({ en: "Raw peanuts", qty_text: "a fistful", provenance: "estimated" }), byKey.get("peanuts")!);
    expect("basis" in g && g.basis).toBe("household");
    expect(g.range!.lo).toBeGreaterThan(10);
    expect(g.why).toContain("a fistful");
  });
});

describe("cards, tags and cook-along suggestions", () => {
  const dish = (rows: Record<string, unknown>[], servings: number | null = 4) => {
    const l = applyOps(emptyLedger("r"), rows.map(ing)).ledger;
    if (servings) l.servings = { count: servings, text: null, provenance: "said" };
    return l;
  };

  test("a protein-rich, fully counted dal earns high protein, fibre and low salt; a few-calorie claim needs every ingredient", () => {
    const l = dish([
      { en: "Toor dal", amount: 2, unit: "cup", provenance: "said" },
      { en: "Moong dal", amount: 1, unit: "cup", provenance: "said" },
      { en: "Turmeric", amount: 1, unit: "tsp", provenance: "said" },
    ]);
    const s = summarize(nutritionOfLedger(l))!;
    expect(s.perServing).toBe(true);
    expect(s.tags).toContain("high_protein");
    expect(s.tags).toContain("high_fibre");
    expect(s.protein.lo).toBeGreaterThanOrEqual(10);
  });

  test("no servings, no claims; a missing amount blocks 'light' and 'low salt' but not 'high protein'", () => {
    const rows = [
      { en: "Toor dal", amount: 2, unit: "cup", provenance: "said" },
      { en: "Salt", provenance: "missing" },
    ];
    const noServings = nutritionOfLedger(dish(rows, null));
    expect(summarize(noServings)!.perServing).toBe(false);
    expect(summarize(noServings)!.tags).toEqual([]);
    const withServings = nutritionOfLedger(dish(rows));
    const tags = summarize(withServings)!.tags;
    expect(tags).not.toContain("light");
    expect(tags).not.toContain("low_salt");
    expect(withServings.confidence).not.toBe("very_rough");
  });

  test("a very rough estimate earns no tags", () => {
    const l = dish([{ en: "Mystery", provenance: "said", amount: 1, unit: "cup" }]);
    const n = nutritionOfLedger(l);
    expect(summarize(n)).toBeNull();
    expect(healthTags({ ...n, confidence: "very_rough" })).toEqual([]);
  });

  test("a lighter swap names the ingredient, so cook-along can show it at the step that uses it", () => {
    const l = applyOps(emptyLedger("r"), [
      ing({ en: "Ghee", amount: 1, unit: "cup", provenance: "said" }),
      ing({ en: "Atta", amount: 2, unit: "cup", provenance: "said" }),
    ]).ledger;
    l.servings = { count: 6, text: null, provenance: "said" };
    const n = nutritionOfLedger(l);
    const ghee = l.ingredients[0]!;
    const swap = n.swaps.find((s) => /ghee/.test(s.en))!;
    expect(swap.ingredientId).toBe(ghee.id);
    expect(swapsForStep({ ingredientIds: [ghee.id] }, n.swaps)).toContain(swap);
    expect(swapsForStep({ ingredientIds: [l.ingredients[1]!.id] }, n.swaps)).not.toContain(swap);
  });
});

test("the cook-along brain sees a lighter option only at the step that uses the ingredient, marked as Svaad's own", () => {
  const l = applyOps(emptyLedger("r"), [
    ing({ en: "Ghee", amount: 1, unit: "cup", provenance: "said" }),
    ing({ en: "Atta", amount: 2, unit: "cup", provenance: "said" }),
  ]).ledger;
  l.servings = { count: 6, text: null, provenance: "said" };
  l.steps = [
    { id: "s1", order: 1, action: { hi: "आटा गूँधिए", en: "Knead the dough" }, ingredientIds: [l.ingredients[1]!.id] },
    { id: "s2", order: 2, action: { hi: "घी डालिए", en: "Add the ghee" }, ingredientIds: [l.ingredients[0]!.id] },
  ].map((x) => Step.parse(x));
  const lines = recipeForGuide(l).split("\n");
  const s1 = lines.find((x) => x.startsWith("1."))!;
  const s2 = lines.find((x) => x.startsWith("2."))!;
  expect(s1).not.toContain("lighter option");
  expect(s2).toContain("lighter option, Svaad's own suggestion, not the cook's method");
  expect(s2).toContain("half the ghee");
});

test("salt 'to taste' is shown as a usual amount but never earns salt advice; a measured salt or a sachet does", () => {
  const taste = applyOps(emptyLedger("r"), [
    ing({ en: "Toor dal", amount: 1, unit: "cup", provenance: "said" }),
    ing({ en: "Salt", qty_text: "स्वाद अनुसार", provenance: "estimated" }),
  ]).ledger;
  taste.servings = { count: 1, text: null, provenance: "said" };
  const a = nutritionOfLedger(taste);
  expect(a.highlights.some((h) => h.kind === "watch" && /Salt/.test(h.text.en))).toBe(false);
  expect(a.swaps.some((x) => /salt/i.test(x.en))).toBe(false);

  const measured = applyOps(emptyLedger("r"), [
    ing({ en: "Toor dal", amount: 1, unit: "cup", provenance: "said" }),
    ing({ en: "Salt", amount: 2, unit: "tbsp", provenance: "said" }),
  ]).ledger;
  measured.servings = { count: 1, text: null, provenance: "said" };
  const b = nutritionOfLedger(measured);
  expect(b.highlights.some((h) => h.kind === "watch" && /Salt/.test(h.text.en))).toBe(true);
  expect(b.swaps.find((x) => /salt/i.test(x.en))?.ingredientId).toBe(measured.ingredients[1]!.id);
});

describe("the raw-material table, INDB spice blends, and the dish cross-check", () => {
  test("a recipe that says cooked rice counts cooked rice, not raw rice three times over", () => {
    expect(matchByName({ en: "Cooked rice", hi: "" })).toBe("rice_cooked");
    expect(matchByName({ en: "Boiled rice", hi: "उबले चावल" })).toBe("rice_cooked");
    expect(matchByName({ en: "Rice", hi: "चावल" })).toBe("rice");
    const cooked = gramsFor(one({ en: "Cooked rice", amount: 1, unit: "cup", provenance: "said" }), byKey.get("rice_cooked")!);
    const raw = gramsFor(one({ en: "Rice", amount: 1, unit: "cup", provenance: "said" }), byKey.get("rice")!);
    // A cup of cooked rice is a lot less food energy than a cup of raw rice.
    const kcal = (f: string, g: { range: { lo: number } | null }) => (g.range!.lo * byKey.get(f)!.per100g.kcal) / 100;
    expect(kcal("rice_cooked", cooked)).toBeLessThan(kcal("rice", raw) / 2);
  });

  test("the ingredient table is raw materials: INDB only for spice blends, never a cooked dish", () => {
    const fromIndb = FOODS.filter((f) => f.source.db === "INDB 2024").map((f) => f.key).sort();
    expect(fromIndb).toEqual(["garam_masala", "rasam_powder", "sambar_powder"]);
    expect(byKey.get("rice_cooked")!.source.db).toBe("USDA SR Legacy");
    expect(byKey.has("chapati")).toBe(false);
    expect(matchByName({ en: "Masala chai", hi: "" })).not.toBe("chai");
    expect(matchByName({ en: "Chai patti", hi: "चाय पत्ती" })).toBe("tea");
    expect(byKey.get("garam_masala")!.source.approx).toBeUndefined();
  });

  test("IFCT's other raw foods are found by their English and regional names", () => {
    expect(FOODS.length).toBeGreaterThan(500);
    expect(matchByName({ en: "Moth", hi: "" })).toBe("ifct_b016");
    expect(matchByName({ en: "Bathua", hi: "" })).toBe("ifct_c008");
    expect(matchByName({ en: "Singhara", hi: "" })).toBe("ifct_f016");
    expect(matchByName({ en: "Bombil", hi: "" })).toBe("ifct_p007");
    expect(matchByName({ en: "Chicken liver", hi: "" })).toBe("ifct_n005");
    expect(matchByName({ en: "Dry red chillies", hi: "" })).toBe("red_chilli");
    expect(matchByName({ en: "Sabudana", hi: "" })).toBe("sabudana");
  });

  test("a name that does not settle the food is left to the model, never guessed", () => {
    expect(matchByName({ en: "Chawli leaves", hi: "" })).toBeNull(); // the bean is in the table, its leaves are not
    expect(matchByName({ en: "Kuttu ka atta", hi: "" })).toBeNull(); // buckwheat flour is not wheat atta
    expect(matchByName({ en: "Potato and cauliflower", hi: "" })).toBeNull(); // two foods in one line
    expect(matchByName({ en: "Dal", hi: "" })).toBeNull(); // which dal?
    expect(matchByName({ en: "Methi leaves", hi: "" })).toBe("methi_leaves");
    expect(matchByName({ en: "Sarson ka tel", hi: "" })).toBe("mustard_oil");
  });

  test("a dish is matched by name, not by one shared word; possessives and spellings do not get in the way", () => {
    expect(matchDish({ en: "Mom's carrot halwa", hi: "" })?.dish.n).toBe("Carrot halwa");
    expect(matchDish({ en: "Gajar ka halwa", hi: "" })?.dish.n).toBe("Carrot halwa");
    expect(matchDish({ en: "Aloo gobi", hi: "" })?.dish.n).toBe("Potato cauliflower");
    expect(matchDish({ en: "Masala Maggi", hi: "" })).toBeNull();
    expect(matchDish({ en: "Dal", hi: "" })).toBeNull();
    expect(matchDish({ en: "", hi: "गाजर का हलवा" })).toBeNull();
  });

  test("the cross-check sets INDB's serving beside Svaad's count and says how they compare", () => {
    const l = applyOps(emptyLedger("r"), [
      ing({ en: "Carrot", amount: 500, unit: "g", provenance: "said" }),
      ing({ en: "Milk", amount: 500, unit: "ml", provenance: "said" }),
      ing({ en: "Sugar", amount: 100, unit: "g", provenance: "said" }),
      ing({ en: "Ghee", amount: 3, unit: "tbsp", provenance: "said" }),
    ]).ledger;
    l.dish.name = { en: "Gajar halwa", hi: "" };
    l.servings = { count: 4, text: null, provenance: "said" };
    const n = nutritionOfLedger(l);
    const r = referenceFor(l, n)!;
    expect(r.name).toBe("Carrot halwa");
    expect(r.match).toBe("exact");
    expect(r.db).toBe("INDB 2024");
    expect(r.verdict).toBe("in_line");
    l.servings = { count: null, text: null, provenance: "missing" };
    expect(referenceFor(l, nutritionOfLedger(l))!.verdict).toBe("unknown");
    // A count far lighter or heavier than INDB's serving is called out, not hidden.
    const light = { servings: { lo: 4, hi: 4 }, perServing: { ...n.perServing, kcal: { lo: 40, hi: 60 } } };
    expect(referenceFor(l, light)!.verdict).toBe("lower");
    const heavy = { servings: { lo: 4, hi: 4 }, perServing: { ...n.perServing, kcal: { lo: 900, hi: 1100 } } };
    expect(referenceFor(l, heavy)!.verdict).toBe("higher");
  });

  test("entries that are not believable are not in the dish file", () => {
    expect(DISHES.some((d) => d.n === "Poori")).toBe(false);
    expect(DISHES.some((d) => d.n === "Paneer kofta curry")).toBe(false);
    expect(DISHES.every((d) => d.s.kcal <= 1000 && d.g > 0)).toBe(true);
    expect(DISHES.length).toBeGreaterThan(700);
  });
});

describe("one line that names several foods", () => {
  test("'salt and sugar' with no amount counts each at its usual amount; 'ghee or oil' counts the first option", () => {
    const l = applyOps(emptyLedger("r"), [
      ing({ en: "Salt and sugar", qty_text: "स्वाद अनुसार", provenance: "estimated" }),
      ing({ en: "Ghee or oil", amount: 2, unit: "tbsp", provenance: "said" }),
    ]).ledger;
    l.servings = { count: 2, text: null, provenance: "said" };
    const n = nutritionOfLedger(l);
    const both = n.items[0]!;
    expect(both.basis).toBe("typical");
    expect(both.food).toContain("Salt");
    expect(both.food).toContain("Sugar");
    const either = n.items[1]!;
    expect(either.food).toBe("Ghee");
    expect(either.why).toContain("first of the options");
  });

  test("an amount given for two foods is shared evenly between them, and says so", () => {
    const l = applyOps(emptyLedger("r"), [ing({ en: "Turmeric and coriander powder", amount: 2, unit: "tsp", provenance: "said" })]).ledger;
    const item = nutritionOfLedger(l).items[0]!;
    expect(item.why).toContain("shared evenly");
    const t = gramsFor(one({ en: "Turmeric", amount: 1, unit: "tsp", provenance: "said" }), byKey.get("turmeric")!).range!;
    const c = gramsFor(one({ en: "Coriander powder", amount: 1, unit: "tsp", provenance: "said" }), byKey.get("coriander_powder")!).range!;
    expect(item.grams!.lo).toBeCloseTo(t.lo + c.lo, 0);
  });

  test("if any part cannot be counted, none of the line is", () => {
    const l = applyOps(emptyLedger("r"), [ing({ en: "Salt and nani secret mix", amount: 1, unit: "tsp", provenance: "said" })]).ledger;
    expect(nutritionOfLedger(l).items[0]!.basis).toBe("none");
  });
});
