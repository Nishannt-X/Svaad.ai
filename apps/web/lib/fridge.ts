import {
  FridgeRecipesRequest, FridgeRecipesResponse, FridgeScanResponse, fridgeCandidate,
  matchRecipes, inventoryKey, rankMatches, MAX_MATCHES, type FridgeItem,
} from "@svaad/contracts/fridge";
import { words } from "@svaad/contracts/health";
import { request, serviceMode } from "./api";
import { demoClient } from "./api/demo";
import type { Lang } from "./model";

export function ingredientsFromText(text: string): FridgeItem[] {
  const parts = text.split(/[,;।\n]|\band\b|\baur\b|\s+और\s+/i);
  return parts.map(part => part.trim().slice(0, 100)).filter(Boolean).map(en => {
    const name = { en, hi: "" };
    return { key: inventoryKey(name), name, confidence: 1, confirm: false, amountHint: "" };
  });
}

export function mergeIngredients(current: FridgeItem[], incoming: FridgeItem[]) {
  const byName = new Map<string, FridgeItem>();
  for (const item of [...current, ...incoming]) {
    const id = item.key || words(item.name.en || item.name.hi).join(" ");
    const prior = byName.get(id);
    if (id && (!prior || (prior.confirm && !item.confirm))) byName.set(id, item);
  }
  return [...byName.values()];
}

export async function scanFridge(images: string[], signal: AbortSignal) {
  const response = await request("/v1/fridge/scan", { method: "POST", body: JSON.stringify({ images }), signal });
  return FridgeScanResponse.parse(response).items;
}

export async function localMatches(input: FridgeRecipesRequest, lang: Lang) {
  const [market, mine] = await Promise.all([demoClient.listings(), demoClient.myBooks()]);
  const books = new Map([...market, ...mine].map(b => [b.id, b]));
  const candidates = [...books.values()]
    .filter(b => b.ledger.status === "complete" && b.ledger.steps.length)
    .map(b => fridgeCandidate(b.ledger, {
      recipeId: b.id, listingId: b.listingId ?? null, title: b.ledger.dish.name,
      cookId: b.cookId, cookName: b.cookName[lang] || b.cookName.en, price: b.price,
      access: b.access === "viewer" ? (b.unlocked ? "free" : "locked") : b.access,
    }));
  return matchRecipes(input.have, candidates, FridgeRecipesRequest.parse(input));
}

export async function recipeMatches(input: FridgeRecipesRequest, lang: Lang, signal: AbortSignal) {
  if (!serviceMode) return localMatches(input, lang);
  const [remote, local] = await Promise.all([
    request("/v1/fridge/recipes", { method: "POST", body: JSON.stringify(input), signal }),
    localMatches(input, lang),
  ]);
  const merged = [...FridgeRecipesResponse.parse(remote).items, ...local];
  return rankMatches(merged, { healthierFirst: input.healthierFirst ?? true }).slice(0, MAX_MATCHES);
}
