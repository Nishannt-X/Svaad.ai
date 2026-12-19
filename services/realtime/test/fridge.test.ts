import { expect, test } from "bun:test";
import { Hono } from "hono";
import type { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { Ingredient, Step } from "@svaad/contracts";
import { FridgeRecipesRequest } from "@svaad/contracts/fridge";
import { fridgeRecipes, registerFridge, scanResult } from "../src/api/fridge";
import { applyOps } from "../src/brain/ledger-ops";
import { DishOp } from "../src/brain/schema";
import type { AuthUser } from "../src/auth";
import { newRecipeRecord, withPhotoUrls } from "../src/app/context";
import { setBedrockClient } from "../src/llm/bedrock";
import { MemoryStore } from "../src/store/memory";

const egg = { name: { en: "Egg", hi: "अंडा" }, amountHint: "3", confidence: 0.5 };

test("scan requires authentication, validates inputs and keeps photos out of the response", async () => {
  const api = new Hono<{ Variables: { user: AuthUser | null } }>();
  api.use("*", async (c, next) => {
    c.set("user", c.req.header("Authorization") ? { userId: "scan-test" } : null);
    await next();
  });
  registerFridge(api);
  const jpeg = Buffer.from([255, 216, 255, ...Array(110).fill(0), 255, 217]).toString("base64");
  const scan = (images: string[], auth = true) => api.request("/fridge/scan", {
    method: "POST", headers: auth ? { Authorization: "test" } : {}, body: JSON.stringify({ images }),
  });
  let calls = 0;
  setBedrockClient({
    async send() {
      calls++;
      const text = JSON.stringify({ items: [["Egg", "अंडा", "3", 0.5]] });
      return { stream: (async function* () {
        yield { contentBlockDelta: { delta: { text } } };
        yield { messageStop: { stopReason: "end_turn" } };
      })() };
    },
  } as unknown as BedrockRuntimeClient);
  try {
    expect((await scan([jpeg], false)).status).toBe(401);
    for (const invalid of [[], ["bad"], [jpeg.repeat(20000)], Array(4).fill(jpeg)]) {
      expect((await scan(invalid)).status).toBe(400);
    }
    expect(calls).toBe(0);
    const res = await scan([jpeg]);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ items: [{ ...egg, key: "egg", confirm: true }] });
    for (let i = 1; i < 12; i++) expect((await scan([jpeg])).status).toBe(200);
    expect((await scan([jpeg])).status).toBe(429);
    expect(calls).toBe(12);
  } finally {
    setBedrockClient(null);
  }
});

test("model observations require valid names and confidence, and cannot supply a key", () => {
  for (const invalid of [["Egg", "अंडा", "", 10], ["Egg", "अंडा", "", 1, "secret"], ["", "अंडा", "", 1]]) {
    expect(() => scanResult({ items: [invalid] })).toThrow();
  }
  expect(scanResult({ items: [["Egg", "अंडा", "", 0.9]] }).items[0]?.confirm).toBe(false);
  expect(scanResult({ items: [] }).items).toEqual([]);
});

test("recipes keep paid methods private, include purchases and omit other owners' private books", async () => {
  const store = new MemoryStore();
  const r = newRecipeRecord("cook");
  r.ledger.status = "complete";
  r.ledger.dish.name = { en: "Omelette", hi: "" };
  r.ledger.ingredients = [Ingredient.parse({ id: "egg", name: egg.name, quantity: { text: "secret amount", provenance: "said" } })];
  r.ledger.steps = [Step.parse({ id: "one", order: 1, action: { en: "secret step" } })];
  const input = FridgeRecipesRequest.parse({ have: [{ key: "egg", name: egg.name }] });
  const find = async (id: string | null) => (await fridgeRecipes(store, id, input)).items;
  await store.putRecipe(r);
  expect(await find(null)).toHaveLength(0);
  expect((await find("cook"))[0]?.access).toBe("owner");
  r.listingId = "l";
  r.visibility = "public";
  await store.putRecipe(r);
  const listing = {
    listingId: "l", recipeId: r.recipeId, cookId: "cook", cookName: "Cook", title: r.ledger.dish.name,
    price: { amountInr: 55 }, visibility: "public" as const, publishedAt: r.createdAt,
    coverPhotoKey: null, description: null, region: null, category: null, diet: null,
    ingredientCount: 1, stepCount: 1, totalTimeMin: 10, salesCount: 0,
  };
  await store.putListing(listing);
  const locked = await find("buyer");
  expect(locked[0]).toMatchObject({ access: "locked", price: 55 });
  expect(JSON.stringify(locked)).not.toContain("secret");
  expect(locked[0]).not.toHaveProperty("ingredients");
  expect(locked[0]).not.toHaveProperty("steps");
  await store.putPurchase({
    purchaseId: "b", buyerId: "buyer", recipeId: r.recipeId, listingId: "l", cookId: "cook",
    title: listing.title, demo: true, purchasedAt: r.createdAt, amountInr: 55,
  });
  await store.putListing({ ...listing, visibility: "unlisted" });
  expect((await find("buyer"))[0]?.access).toBe("buyer");
  expect(await find("other")).toHaveLength(0);
  await store.putListing({ ...listing, price: { amountInr: 0 } });
  expect((await find(null))[0]?.access).toBe("free");
});

test("a conflicting translation or an ambiguous label requires confirmation", () => {
  const { items } = scanResult({ items: [["lettuce", "पत्ता गोभी", "", 0.99], ["juice", "रस", "", 0.96]] });
  expect(items[0]).toMatchObject({ name: { en: "lettuce", hi: "lettuce" }, confirm: true });
  expect(items[1]).toMatchObject({ key: null, confirm: true });
});

test("the scribe's dish tags drive a craving server side and never reach the response", async () => {
  const store = new MemoryStore();
  const r = newRecipeRecord("cook");
  r.ledger.status = "complete";
  r.ledger.dish.name = { en: "Egg bhurji", hi: "" };
  r.ledger.ingredients = [Ingredient.parse({ id: "egg", name: egg.name, quantity: { text: "two", provenance: "said" } })];
  r.ledger.steps = [Step.parse({ id: "one", order: 1, action: { en: "Scramble" } })];
  const { ledger } = applyOps(r.ledger, [DishOp.parse({ op: "dish", meals: ["Breakfast", "brunch"], tastes: ["SPICY", "umami"] })]);
  expect(ledger.dish).toMatchObject({ meals: ["breakfast"], tastes: ["spicy"] });
  await store.putRecipe({ ...r, ledger });
  const find = async (craving: "spicy" | "sweet") =>
    (await fridgeRecipes(store, "cook", FridgeRecipesRequest.parse({ have: [{ key: "egg", name: egg.name }], craving, meal: "breakfast" }))).items;
  expect((await find("spicy"))[0]?.fit).toBe(3);
  expect((await find("sweet"))[0]?.fit).toBe(1);
  const body = JSON.stringify(await find("spicy"));
  expect(body).not.toContain("meals");
  expect(body).not.toContain("tastes");
  // Recipe and live ledger responses blank the tags too.
  expect((await withPhotoUrls({ getUrl: async (k: string) => k } as never, ledger)).dish).toMatchObject({ meals: [], tastes: [] });
  // An explicit empty list clears them, an omitted one keeps them.
  expect(applyOps(ledger, [DishOp.parse({ op: "dish", en: "Egg bhurji" })]).ledger.dish.tastes).toEqual(["spicy"]);
  expect(applyOps(ledger, [DishOp.parse({ op: "dish", tastes: [] })]).ledger.dish.tastes).toEqual([]);
});
