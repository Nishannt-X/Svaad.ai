/**
 * The nutrition line on a listing's card. Worked out when a recipe is
 * published (and again when its owner edits it), then kept on the listing, so
 * browsing the market never has to compute anything.
 */
import type { NutritionSummary, RecipeLedger } from "@svaad/contracts";
import { nutritionOfLedger, summarize, type HomeMeasures } from "@svaad/contracts/health";
import { nutritionFor, pickWithModel } from "./service";
import type { Store } from "../store/types";

type Files = Parameters<typeof nutritionFor>[0];

/**
 * The full calculation (the model may help match unusual ingredient names),
 * but never waiting more than `timeoutMs`: after that the name-matching result
 * is used, and the full one is kept for the next time.
 */
export async function listingNutrition(files: Files, recipeId: string, ledger: RecipeLedger, timeoutMs = 8000, measures?: HomeMeasures | null): Promise<NutritionSummary | null> {
  const quick = () => summarize(nutritionOfLedger(ledger));
  try {
    const full = nutritionFor(files, recipeId, ledger, pickWithModel, measures);
    full.catch(() => undefined);
    const timer = new Promise<null>((ok) => setTimeout(() => ok(null), timeoutMs));
    const n = await Promise.race([full, timer]);
    return n ? summarize(n) : quick();
  } catch {
    return quick();
  }
}

/** Bring a recipe's listing up to date after an edit. Never throws. */
export async function refreshListing(store: Store, files: Files, recipeId: string, ledger: RecipeLedger, listingId: string | null, measures?: HomeMeasures | null) {
  if (!listingId) return;
  try {
    const l = await store.getListing(listingId);
    if (!l) return;
    l.nutrition = await listingNutrition(files, recipeId, ledger, 8000, measures);
    await store.putListing(l);
  } catch (e) {
    console.warn("[health] could not refresh listing:", (e as Error).message);
  }
}
