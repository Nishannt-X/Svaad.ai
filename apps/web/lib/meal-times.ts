/**
 * The user's meal times (profile setting), kept in this browser like the
 * language and theme. The fridge finder reads them to pick the meal from the
 * clock; the service never needs them.
 */
import { DEFAULT_MEAL_TIMES, MealTimes, validMealTimes } from "@svaad/contracts/fridge";
import { load, save } from "./api/store";

const KEY = "mealTimes";
const listeners = new Set<() => void>();
let cached: { raw: string; times: MealTimes } | null = null;

/** The saved times, or the defaults when nothing usable is saved. Same object until they change. */
export function getMealTimes(): MealTimes {
  const stored = load<unknown>(KEY, null);
  const raw = JSON.stringify(stored);
  if (cached?.raw === raw) return cached.times;
  const parsed = MealTimes.safeParse(stored);
  const times = parsed.success && validMealTimes(parsed.data) ? parsed.data : DEFAULT_MEAL_TIMES;
  cached = { raw, times };
  return times;
}

export const sameMealTimes = (a: MealTimes, b: MealTimes) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Saves valid times (or clears them with null, back to the defaults). Returns
 * false for times that do not make a day, or when the browser would not
 * store them (private mode, full storage).
 */
export function setMealTimes(times: MealTimes | null): boolean {
  if (times && !validMealTimes(times)) return false;
  save(KEY, times);
  // save() swallows storage errors, so check what actually stuck.
  const stuck = JSON.stringify(load<unknown>(KEY, null)) === JSON.stringify(times);
  listeners.forEach((l) => l());
  return stuck;
}

/**
 * For useSyncExternalStore. Fires when the times change (here or in another
 * tab) and also every half minute and when the tab comes back into view, so a
 * meal picked from the clock moves on when its time comes.
 */
export function subscribeMealTimes(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => { if (!e.key || e.key.endsWith(KEY)) listener(); };
  const onVisible = () => { if (document.visibilityState === "visible") listener(); };
  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", listener);
  document.addEventListener("visibilitychange", onVisible);
  const tick = window.setInterval(listener, 30_000);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", listener);
    document.removeEventListener("visibilitychange", onVisible);
    window.clearInterval(tick);
  };
}
