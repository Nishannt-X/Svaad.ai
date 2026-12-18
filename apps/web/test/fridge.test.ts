import { expect, test } from "bun:test";
import { coverageOf, groupOf, healthScore, pantry, rankMatches } from "@svaad/contracts/fridge";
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
