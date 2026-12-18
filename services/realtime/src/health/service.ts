/**
 * Nutrition for a recipe, computed on request and kept next to the recipe in
 * storage until the ledger changes. Which food each ingredient is gets
 * remembered by name, so the model is asked about a name only once.
 */
import type { Nutrition, RecipeLedger } from "@svaad/contracts";
import { config } from "../config";
import { streamJson } from "../llm/bedrock";
import { FOODS, byKey, compoundLine, computeNutrition, matchByName, measuresKey, nameKey, type HomeMeasures } from "@svaad/contracts/health";
import { referenceFor } from "@svaad/contracts/health/dishes";

interface Files {
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<unknown>;
}

interface Cached {
  nutrition: Nutrition | null;
  /** Ingredient name (normalised) → food key, or null when nothing in the table fits. */
  foodMap: Record<string, string | null>;
  /** Fingerprint of the cook's own measures the result was counted with ("" = generic). */
  measures?: string;
}

const keyFor = (recipeId: string) => `recipes/${recipeId}/health/nutrition.json`;

async function load(files: Files, recipeId: string): Promise<Cached> {
  try {
    const b = await files.get(keyFor(recipeId));
    if (b) return JSON.parse(new TextDecoder().decode(b)) as Cached;
  } catch {
    // A missing or unreadable cache is rebuilt.
  }
  return { nutrition: null, foodMap: {} };
}

type Pick = (names: { id: string; hi: string; en: string }[]) => Promise<Record<string, string | null>>;

/** Ask the model to pick a food key for each name. It may only choose from the table or say none. */
export const pickWithModel: Pick = async (names) => {
  if (!names.length) return {};
  const list = FOODS.map((f) => `${f.key}: ${f.names.slice(0, 3).join(", ")}`).join("\n");
  const res = await streamJson({
    modelId: config.scribeModel,
    system:
      "You match Indian kitchen ingredients to a food table. For each ingredient, answer with the key of the food it is, or null when none of the foods is the same ingredient. Choose the plain form (a chopped onion is onion). Do not pick a food that is only similar in use: a sauce is not a spice, a brand you do not know is null. Answer only with JSON: {\"map\": {\"<id>\": \"<key>\" | null}}.",
    user: `Foods (key: names):\n${list}\n\nIngredients:\n${names.map((n) => `${n.id}: ${[n.en, n.hi].filter(Boolean).join(" / ")}`).join("\n")}`,
    maxTokens: 600,
    temperature: 0,
    timeoutMs: 20000,
  });
  const map = ((res.json as { map?: Record<string, unknown> } | null)?.map ?? {}) as Record<string, unknown>;
  const out: Record<string, string | null> = {};
  for (const n of names) {
    const v = map[n.id];
    out[n.id] = typeof v === "string" && byKey.has(v) ? v : null;
  }
  return out;
};

/**
 * Which food each ingredient is: by name first, then the model for the rest.
 * Updates `foodMap` with what it learns. `settled` is false when the model
 * could not be reached, so the result is not kept.
 */
export async function mapFoods(ledger: RecipeLedger, foodMap: Record<string, string | null>, pick: Pick = pickWithModel) {
  const out = new Map<string, string | null>();
  const ask: { id: string; hi: string; en: string; nk: string }[] = [];
  for (const ing of ledger.ingredients) {
    const nk = nameKey(ing.name);
    if (nk in foodMap) {
      out.set(ing.id, foodMap[nk] ?? null);
      continue;
    }
    const byName = matchByName(ing.name);
    if (byName) {
      out.set(ing.id, byName);
      foodMap[nk] = byName;
    } else if (compoundLine(ing.name)) {
      // "Salt and sugar": the calculator counts each part itself; the model would pick only one.
      out.set(ing.id, null);
      foodMap[nk] = null;
    } else ask.push({ id: ing.id, hi: ing.name.hi, en: ing.name.en, nk });
  }
  if (ask.length) {
    let picked: Record<string, string | null> = {};
    try {
      picked = await pick(ask);
    } catch (e) {
      console.warn("[health] food match by model failed:", (e as Error).message);
      // Leave them unmapped this time and try again on the next request.
      for (const a of ask) out.set(a.id, null);
      return { foods: out, settled: false };
    }
    for (const a of ask) {
      const v = picked[a.id];
      const k = typeof v === "string" && byKey.has(v) ? v : null;
      out.set(a.id, k);
      foodMap[a.nk] = k;
    }
  }
  return { foods: out, settled: true };
}

/**
 * The recipe's nutrition for its current version, computed once per version.
 * `measures` are the recipe owner's own katori/chammach/glass sizes; a new
 * measurement changes the fingerprint, so the result is worked out again.
 */
export async function nutritionFor(files: Files, recipeId: string, ledger: RecipeLedger, pick: Pick = pickWithModel, measures?: HomeMeasures | null): Promise<Nutrition> {
  const cached = await load(files, recipeId);
  const fp = measuresKey(measures);
  // Kept results from before the INDB cross-check existed are worked out again once.
  if (cached.nutrition && cached.nutrition.version === ledger.version && "reference" in cached.nutrition && (cached.measures ?? "") === fp) return cached.nutrition;
  const { foods, settled } = await mapFoods(ledger, cached.foodMap, pick);
  const computed = computeNutrition(ledger, foods, measures);
  const nutrition: Nutrition = { recipeId, version: ledger.version, computedAt: new Date().toISOString(), ...computed, reference: referenceFor(ledger, computed) };
  if (!settled) return nutrition;
  try {
    await files.put(keyFor(recipeId), new TextEncoder().encode(JSON.stringify({ nutrition, foodMap: cached.foodMap, measures: fp } satisfies Cached)), "application/json");
  } catch (e) {
    console.warn("[health] could not keep nutrition:", (e as Error).message);
  }
  return nutrition;
}
