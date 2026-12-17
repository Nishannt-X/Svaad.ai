import { describe, expect, test } from "bun:test";
import { emptyLedger, type RecipeLedger } from "@svaad/contracts";
import { applyOps } from "../src/brain/ledger-ops";
import { byKey, computeNutrition, gramsFor, matchByName, measureFromWords } from "@svaad/contracts/health";
import { mapFoods, nutritionFor } from "../src/health/service";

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
    expect(a.items.find((i) => i.name.en === "Nani secret mix")!.food).toContain("curry powder");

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
