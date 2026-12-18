import { describe, expect, test } from "bun:test";
import { FeedbackDigest, Ingredient, Step } from "@svaad/contracts";
import { applyCookAnswer, withBuyerQuestions } from "@svaad/contracts/feedback";
import { restApi } from "../src/api/rest";
import { getApp, newRecipeRecord, setApp } from "../src/app/context";
import { decideFeedback, getFeedbackDigest, recordFeedback } from "../src/feedback";
import { GuideDecision, guideFeedback } from "../src/brain/guide";
import { applyOps } from "../src/brain/ledger-ops";
import { MemoryStore } from "../src/store/memory";

async function fixture() {
  const store = new MemoryStore();
  const r = newRecipeRecord("dev-dadi");
  r.ledger.ingredients.push(Ingredient.parse({ id: "water", name: { en: "water" }, quantity: { provenance: "missing" } }));
  r.ledger.steps.push(Step.parse({ id: "boil", order: 1, action: { en: "Boil the water" } }));
  await store.putRecipe(r);
  return { store, r, ledger: r.ledger };
}

describe("cook-along feedback", () => {
  test("only signed-in readers post, only the cook sees the digest and edits, and responses hide identities", async () => {
    const { store, r } = await fixture();
    r.listingId = "listing";
    await store.putRecipe(r);
    await store.putListing({
      listingId: "listing", recipeId: r.recipeId, title: r.ledger.dish.name, cookId: r.ownerId, cookName: "Dadi",
      description: null, region: null, category: null, diet: null, coverPhotoKey: null, price: { amountInr: 50 },
      visibility: "public", ingredientCount: 1, stepCount: 1, totalTimeMin: null, salesCount: 1, publishedAt: r.createdAt,
    });
    await store.putPurchase({
      purchaseId: "purchase", listingId: "listing", recipeId: r.recipeId, title: r.ledger.dish.name,
      buyerId: "dev-learner", cookId: r.ownerId, amountInr: 50, demo: true, purchasedAt: r.createdAt,
    });
    setApp({ store, media: getApp().media });
    const api = restApi();
    const path = "/recipes/" + r.recipeId + "/feedback";
    const request = (user: string, suffix: string, input?: unknown) => api.request(path + suffix, {
      method: input ? "POST" : "GET",
      headers: user ? { Authorization: "Bearer dev:" + user, "Content-Type": "application/json" } : {},
      body: input ? JSON.stringify(input) : undefined,
    });
    const data = { kind: "question", ingredientId: "water", text: "Water? test@example.org 9876543210", sessionId: "secret-id" };
    expect((await request("", "", data)).status).toBe(401);
    expect((await request("other", "", data)).status).toBe(404);
    expect((await request("learner", "", { ...data, text: "x".repeat(501) })).status).toBe(400);
    expect((await request("learner", "", { ...data, ingredientId: "walnut" })).status).toBe(400);
    expect((await request("learner", "", { kind: "question", text: " " })).status).toBe(400);
    const results = await Promise.all([request("learner", "", data), request("learner", "", data)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    expect((await request("learner", "", { kind: "taste", tags: ["too_salty", "too_salty"] })).status).toBe(201);
    expect((await request("learner", "/digest")).status).toBe(404);
    const raw = await (await request("dadi", "/digest")).text();
    expect(raw).not.toMatch(/authorHash|buyerId|learner|secret-id|test@example.org|9876543210|members/);
    const d = FeedbackDigest.parse(JSON.parse(raw));
    expect(d).toMatchObject({ openCount: 1, reports: 1, total: 2, tags: [{ tag: "too_salty", count: 1 }] });
    const url = "/themes/" + d.themes[0]!.id;
    const answer = { status: "answered", answer: "डेढ़ कप", quantity: true };
    expect((await request("learner", url, answer)).status).toBe(404);
    expect((await request("dadi", url, { status: "answered" })).status).toBe(400);
    // The ledger persists after a listing is removed. Avoid background nutrition calls here.
    r.listingId = null;
    await store.putRecipe(r);
    expect((await (await request("dadi", url, answer)).json()).openCount).toBe(0);
    expect((await request("dadi", url, answer)).status).toBe(200);
    const edited = (await store.getRecipe(r.recipeId))!;
    expect(edited.ledger.version).toBe(r.ledger.version + 1);
    expect(edited.ledger.ingredients[0]!.quantity).toMatchObject({
      provenance: "said", amount: null, unit: null, text: "डेढ़ कप", evidence: { via: "cook", words: "डेढ़ कप" },
    });
    edited.listingId = "listing";
    await store.putRecipe(edited);
    const buyer = await api.request("/recipes/" + r.recipeId, { headers: { Authorization: "Bearer dev:learner" } });
    expect((await buyer.json()).ledger.openQuestions).toEqual([]);
  });

  test("rate limits are per cook and recipe and applied after deduplication", async () => {
    const { store, ledger } = await fixture();
    const send = (text: string, user = "buyer") => recordFeedback(store, ledger, user, { kind: "taste", text });
    await Promise.all(Array.from({ length: 20 }, (_, i) => send("note " + i)));
    expect((await send("note 2")).created).toBe(false);
    await expect(send("new note")).rejects.toMatchObject({ status: 429 });
    expect((await send("new note", "another")).created).toBe(true);
    await store.deleteRecipe(ledger.id);
    expect(await store.listFeedback(ledger.id)).toEqual([]);
  });

  test("model merges similar questions once and answered members stay resolved across calls", async () => {
    const { store, ledger, r } = await fixture();
    await recordFeedback(store, ledger, "one", { kind: "question", text: "Can I freeze it?" });
    await recordFeedback(store, ledger, "two", { kind: "question", text: "Does it freeze well?" });
    let calls = 0;
    const digest = () => getFeedbackDigest(store, ledger, { word: async (groups) => {
      calls++;
      return { items: [{ ids: groups.flatMap((g) => [g.id, g.id]), question: { en: "Can it be frozen?", hi: "इसे जमा सकते हैं?" } }] };
    } });
    const [first, second] = await Promise.all([digest(), digest()]);
    expect(calls).toBe(1);
    expect(first.themes).toEqual(second.themes);
    expect(first).toMatchObject({ openCount: 1, wording: "model" });
    expect(first.themes[0]!.count).toBe(2);
    const saved = await decideFeedback(store, r, first.themes[0]!.id, { status: "dismissed" });
    expect(saved.digest.openCount).toBe(0);
  });

  test("model failure and unsafe wording retain deterministic themes and never repeat a live question", async () => {
    const { store, ledger } = await fixture();
    await recordFeedback(store, ledger, "one", { kind: "unclear", stepId: "boil" });
    await recordFeedback(store, ledger, "two", { kind: "question", stepId: "boil", text: "What heat?" });
    const d = await getFeedbackDigest(store, ledger, { word: async () => { throw Error("offline"); } });
    expect(d).toMatchObject({ openCount: 1, wording: "rules" });
    expect(d.themes[0]!.count).toBe(2);
    const first = withBuyerQuestions(ledger, d.themes);
    expect(first.added).toHaveLength(1);
    expect(withBuyerQuestions(first.ledger, d.themes).added).toHaveLength(0);
    first.ledger.openQuestions[0]!.status = "answered";
    expect((await getFeedbackDigest(store, first.ledger, { useModel: false })).openCount).toBe(0);
    await recordFeedback(store, ledger, "three", { kind: "question", text: "Can it keep?" });
    const unsafe = await getFeedbackDigest(store, ledger, { word: async (groups) => ({
      items: [{ ids: [groups[0]!.id], question: { en: "Call 9876543210", hi: "फ़ोन करें" } }],
    }) });
    expect(unsafe.wording).toBe("rules");
    expect(JSON.stringify(unsafe)).not.toContain("9876543210");
  });

  test("ingredient substitutions stay separate from quantities and previously spoken amounts are preserved", async () => {
    const { store, ledger } = await fixture();
    await recordFeedback(store, ledger, "one", { kind: "question", ingredientId: "water", text: "How much water?" });
    await recordFeedback(store, ledger, "two", { kind: "question", ingredientId: "water", text: "Can I use stock?" });
    const d = await getFeedbackDigest(store, ledger, { useModel: false });
    expect(d.openCount).toBe(2);
    const theme = d.themes[0]!;
    const note = applyCookAnswer(ledger, theme, "Stock is fine");
    expect(note.ingredients[0]!.quantity.provenance).toBe("missing");
    expect(note.tips[0]!.text.en).toBe("Stock is fine");
    const first = applyCookAnswer(ledger, theme, "one cup", undefined, true);
    const second = applyCookAnswer(first, theme, "Add some more later", undefined, true);
    expect(second.ingredients[0]!.quantity).toMatchObject({ text: "one cup", evidence: { words: "one cup" } });
  });
});

test("a learner question survives an existing amount, and a camera event cannot create it", async () => {
  const { store, ledger } = await fixture();
  ledger.ingredients[0]!.quantity = { ...ledger.ingredients[0]!.quantity, amount: 1, unit: "cup", provenance: "said" };
  const gap = { about: "ingredient", refId: "water", question: "Can I use stock instead of water?" };
  const reply = GuideDecision.parse({ action: "speak", gap });
  expect(guideFeedback(ledger, reply, null, "test")).toBeNull();
  expect(guideFeedback(ledger, GuideDecision.parse({ gap: { ...gap, refId: "wrong" } }), gap.question, "test")).toBeNull();
  const feedback = guideFeedback(ledger, reply, gap.question, "test")!;
  await recordFeedback(store, ledger, "learner", feedback);
  const digest = await getFeedbackDigest(store, ledger, { useModel: false });
  const resumed = withBuyerQuestions(ledger, digest.themes).ledger;
  const afterTurn = applyOps(resumed, []).ledger;
  expect(afterTurn.openQuestions[0]).toMatchObject({ refId: "water", status: "open", fromBuyers: { count: 1 } });
  expect(afterTurn.ingredients[0]!.quantity.amount).toBe(1);
});
