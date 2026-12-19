import { expect, test } from "bun:test";
import { RecipeLedger } from "@svaad/contracts";
import { capMatches, coverageOf, dishTags, fitOf, groupOf, healthScore, mealAt, pantry, rankMatches, splitPicks, validMealTimes } from "@svaad/contracts/fridge";
import { demoClient } from "../lib/api/demo";
import { ingredientsFromText, localMatches, mergeIngredients } from "../lib/fridge";

const line = (en: string) => ({ name: { en, hi: "" } });

test("staples are optional assumptions and compound ingredients require all parts or one alternative", () => {
  const have = pantry(ingredientsFromText("प्याज़, tomato, oil"));
  const lines = [line("Onion"), line("Salt"), line("Ghee or oil"), line("Tomato and garlic"), { ...line("Curd"), optional: true }];
  const assumed = coverageOf(have, lines, { staples: true });
  expect(assumed).toMatchObject({ need: 3, have: 2 });
  expect(assumed.missing.map(m => m.en)).toEqual(["garlic"]);
  expect(groupOf(assumed)).toBe("few");
  expect(coverageOf(have, lines, { staples: false })).toMatchObject({ need: 5, have: 3 });
  expect(coverageOf(pantry(ingredientsFromText("milk, rice")), [line("coconut milk"), line("cooked rice")], { staples: false }).have).toBe(0);
});

test("coverage group first, optional nutrition then time, with stable ties", () => {
  const base = { group: "now" as const, title: line("Dal").name, need: 2, have: 2, quick: false, healthScore: 1 };
  const choices = [
    { ...base, recipeId: "later", group: "few" as const, have: 1, healthScore: 3 },
    { ...base, recipeId: "fast", quick: true, healthScore: 0 },
    { ...base, recipeId: "b" }, { ...base, recipeId: "a" },
  ];
  expect(rankMatches(choices, { healthierFirst: true }).map(m => m.recipeId)).toEqual(["a", "b", "fast", "later"]);
  expect(rankMatches(choices, { healthierFirst: false })[0]?.recipeId).toBe("fast");
  expect(healthScore(null, [{ kind: "watch", text: { en: "Salt: high", hi: "" } }])).toBe(-1);
});

test("manual confirmation replaces uncertain sightings and local matching finds sample recipes", async () => {
  const onion = ingredientsFromText("onion")[0]!;
  const items = mergeIngredients([{ ...onion, confirm: true }], ingredientsFromText("onions, tomatoes, thick poha, peanuts, curry leaves"));
  expect(items[0]?.confirm).toBe(false);
  expect(items).toHaveLength(5);
  const matches = await localMatches({ have: items }, "en");
  expect(matches.some(m => m.group === "now" && m.title.en.includes("poha"))).toBe(true);
  expect(matches.every(m => m.missing.length === m.need - m.have)).toBe(true);
});

test("generic inventory names cannot turn into specific ingredients", () => {
  const foods = pantry(ingredientsFromText("juice, meat, sauce, lettuce"));
  for (const key of ["lemon", "mutton", "ketchup", "cabbage"]) expect(foods.keys.has(key)).toBe(false);
  expect(foods.keys.has("ifct_c025")).toBe(true);
});

test("the clock suggests a meal, with late night as snack time", () => {
  const at = (h: number) => mealAt(new Date(2026, 11, 19, h, 30));
  expect([4, 5, 10, 11, 15, 16, 18, 19, 22, 23].map(at)).toEqual(
    ["snack", "breakfast", "breakfast", "lunch", "lunch", "snack", "snack", "dinner", "dinner", "snack"]);
});

test("sample recipes get believable hidden tags", async () => {
  const books = await demoClient.listings();
  const tags = (id: string) => dishTags(books.find(b => b.id.includes(id))!.ledger);
  expect(tags("halwa")).toMatchObject({ meals: ["snack"], tastes: expect.arrayContaining(["sweet", "rich"]) });
  expect(tags("halwa").tastes).not.toContain("savory");
  expect(tags("kanda-poha").meals).toEqual(["breakfast"]);
  expect(tags("nimbu").meals).not.toContain("breakfast");
  expect(tags("nimbu").tastes).toContain("cooling");
  expect(tags("tenga").tastes).not.toContain("crunchy");
  expect(tags("rasam").tastes).toContain("spicy");
});

test("fit ranks before coverage, and picks keep only the best fit", () => {
  const base = { group: "now" as const, title: line("Dal").name, need: 2, have: 2, quick: false, healthScore: 0 };
  const items = [
    { ...base, recipeId: "now-plain", fit: 0 },
    { ...base, recipeId: "few-meal", group: "few" as const, have: 1, fit: 1 },
    { ...base, recipeId: "more-both", group: "more" as const, have: 0, fit: 3 },
    { ...base, recipeId: "now-both", fit: 3 },
  ];
  expect(rankMatches([...items], { healthierFirst: true }).map(m => m.recipeId)).toEqual(["now-both", "more-both", "few-meal", "now-plain"]);
  const split = splitPicks(items, { healthierFirst: true });
  expect(split.fit).toBe(3);
  expect(split.picks.map(m => m.recipeId)).toEqual(["now-both", "more-both"]);
  // The rest are back in plain coverage order.
  expect(split.rest.map(m => m.recipeId)).toEqual(["now-plain", "few-meal"]);
  expect(splitPicks(items.map(m => ({ ...m, fit: 0 })), { healthierFirst: true }).picks).toEqual([]);
  expect(fitOf({ meals: ["lunch"], tastes: ["sweet"] }, { craving: "sweet", meal: "breakfast" })).toBe(2);
});

test("a craving puts matching samples first without exposing tags", async () => {
  const have = ingredientsFromText("carrot, milk, ghee, onion, poha, peanuts, lemon");
  const sweet = await localMatches({ have, craving: "sweet", meal: "breakfast" }, "en");
  expect(sweet[0]?.title.en).toContain("halwa");
  expect(sweet[0]?.fit).toBe(2);
  const morning = await localMatches({ have, meal: "breakfast" }, "en");
  expect(morning[0]?.title.en).toContain("poha");
  expect(JSON.stringify(sweet)).not.toMatch(/"(meals|tastes)"/);
});

test("a long list of picks still leaves room for other dishes", () => {
  const base = { title: line("Dal").name, need: 4, have: 1, quick: false, healthScore: 0 };
  const picks = Array.from({ length: 40 }, (_, i) => ({ ...base, recipeId: `pick-${i}`, group: "more" as const, fit: 3 }));
  const kept = capMatches([...picks, { ...base, recipeId: "make-now", group: "now" as const, need: 1, have: 1, fit: 0 }], { healthierFirst: true });
  expect(kept).toHaveLength(30);
  expect(kept.map(m => m.recipeId)).toContain("make-now");
  expect(splitPicks(kept, { healthierFirst: true }).rest.map(m => m.recipeId)).toEqual(["make-now"]);
});

test("name keywords match whole words, not ingredients or look-alikes", () => {
  const dish = (en: string, category: string | null = null) => dishTags(RecipeLedger.parse({
    id: "x", version: 1, createdAt: "", updatedAt: "", servings: {}, cook: {}, dish: { name: { en, hi: "" }, category },
  }));
  expect(dish("Sweet corn soup").tastes).not.toContain("sweet");
  expect(dish("Butternut squash soup").tastes).not.toContain("rich");
  expect(dish("Steamed lemon aloo bhaji", "curry").tastes).not.toContain("crunchy");
  expect(dish("Onion pakoras").tastes).toContain("crunchy");
  expect(dish("Butter chicken", "curry").tastes).toContain("rich");
});

test("custom meal times move the boundaries, and late night can be off or after midnight", () => {
  const at = (h: number, m: number, times: Parameters<typeof mealAt>[1]) => mealAt(new Date(2026, 11, 19, h, m), times);
  const late = { breakfast: "07:30", lunch: "13:00", snack: "17:30", dinner: "20:30", lateNight: "00:30" };
  expect(validMealTimes(late)).toBe(true);
  expect([[7, 29], [7, 30], [12, 59], [13, 0], [20, 29], [23, 59], [0, 29], [0, 30], [6, 0]].map(([h, m]) => at(h!, m!, late)))
    .toEqual(["snack", "breakfast", "breakfast", "lunch", "snack", "dinner", "dinner", "snack", "snack"]);
  const noLateNight = { ...late, lateNight: null };
  expect([at(2, 0, noLateNight), at(7, 0, noLateNight)]).toEqual(["dinner", "dinner"]);
  // Out of order or repeated times do not make a day; the defaults apply instead.
  const swapped = { ...late, breakfast: "14:00" };
  expect(validMealTimes(swapped)).toBe(false);
  expect(validMealTimes({ ...late, snack: "13:00" })).toBe(false);
  expect(at(14, 30, swapped)).toBe("lunch");
  expect(validMealTimes({ ...late, dinner: "25:00" })).toBe(false);
});

test("meal times report a save the browser refused instead of pretending it worked", async () => {
  const { getMealTimes, setMealTimes } = await import("../lib/meal-times");
  const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const data = new Map<string, string>();
  let full = false;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { if (full) throw new Error("QuotaExceededError"); data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  } });
  try {
    const times = { breakfast: "07:30", lunch: "13:00", snack: "17:30", dinner: "20:30", lateNight: null };
    expect(setMealTimes(times)).toBe(true);
    expect(getMealTimes()).toEqual(times);
    full = true;
    expect(setMealTimes({ ...times, breakfast: "08:00" })).toBe(false);
    expect(getMealTimes().breakfast).toBe("07:30");
    expect(setMealTimes({ ...times, lunch: "06:00" })).toBe(false);
    expect(setMealTimes(null)).toBe(true);
    expect(getMealTimes().breakfast).toBe("05:00");
  } finally {
    if (real) Object.defineProperty(globalThis, "localStorage", real);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
