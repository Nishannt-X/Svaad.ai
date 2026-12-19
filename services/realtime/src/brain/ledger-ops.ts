/**
 * Applies the brain's ledger operations to a RecipeLedger.
 *
 * This is deterministic bookkeeping only (ids, ordering, provenance rules,
 * open-question tracking). Only unambiguous counts are recovered from words.
 */
import type { Bilingual, Ingredient, OpenQuestion, RecipeLedger, Step } from "@svaad/contracts";
import { MEALS, RecipeLedger as LedgerSchema, TASTES, countFromIngredientWords, honestProvenance, isUnheardQuantityText } from "@svaad/contracts";
import { cookingWithoutEnd } from "@svaad/contracts/kitchen-sense";
import type { LedgerOp } from "./schema";

/** Id prefix of the session's question about how a cooking step ends. */
export const STEP_DONE_QUESTION = "q_done_";

export interface ApplyResult {
  ledger: RecipeLedger;
  changes: string[];
  /** Ids created in this batch, keyed by the op index. */
  created: Record<number, string>;
}

const norm = (s: string | null | undefined) =>
  (s ?? "")
    .toLowerCase()
    .normalize("NFC")
    .replace(/[\s\-_.,]+/g, " ")
    .trim();

function nextId(prefix: string, existing: { id: string }[]): string {
  let max = 0;
  for (const e of existing) {
    const m = e.id.startsWith(prefix + "_") ? Number(e.id.slice(prefix.length + 1)) : NaN;
    if (Number.isFinite(m) && m > max) max = m;
  }
  return `${prefix}_${max + 1}`;
}

function bi(hi: string | null | undefined, en: string | null | undefined, prev?: Bilingual | null): Bilingual {
  return { hi: hi ?? prev?.hi ?? "", en: en ?? prev?.en ?? "" };
}

const label = (b: Bilingual) => b.en || b.hi;

export function findIngredient(ledger: RecipeLedger, ref: string | null | undefined, hi?: string | null, en?: string | null) {
  if (ref) {
    const byId = ledger.ingredients.find((i) => i.id === ref);
    if (byId) return byId;
  }
  const keys = [ref, hi, en].map(norm).filter(Boolean);
  if (!keys.length) return undefined;
  return ledger.ingredients.find((i) => {
    const names = [norm(i.name.en), norm(i.name.hi)].filter(Boolean);
    return keys.some((k) => names.includes(k));
  });
}

function ingredientQuantity(op: Extract<LedgerOp, { op: "ingredient" }>, name: Bilingual, previous?: Ingredient["quantity"]): Ingredient["quantity"] | undefined {
  // An approximation or a camera reading is an amount in its own right, so only a spoken one can be unclear.
  const unclear = !!op.qty_unclear && op.provenance !== "estimated" && op.provenance !== "seen";
  if (op.provenance === "missing" || unclear) {
    if (previous && previous.provenance !== "missing" && !unclear) return previous;
    return { amount: null, unit: null, text: "", provenance: "missing", note: op.qty_note };
  }

  const unheard = isUnheardQuantityText(op.qty_text);
  if (op.amount == null && unheard) return previous;
  const text = unheard ? "" : (op.qty_text?.trim() ?? "");
  // No new amount: the same words again, or only a better unit ("a big spoon, I mean") or provenance.
  if (op.amount == null && (!text || (text === previous?.text && previous.amount != null))) {
    const unit = previous?.amount != null && op.unit ? op.unit : previous?.unit;
    if (!previous || previous.provenance === "missing" || (!op.provenance && unit === previous.unit)) return previous;
    return { ...previous, unit: unit ?? null, provenance: honestProvenance(op.provenance ?? previous.provenance, previous.text, previous.amount), note: op.qty_note ?? previous.note };
  }

  const count = op.amount == null && (!op.unit || op.unit === "piece") ? countFromIngredientWords(text, name) : null;
  const amount = op.amount ?? count;
  return {
    amount,
    unit: op.unit ?? (count != null ? "piece" : null),
    text,
    provenance: honestProvenance(op.provenance ?? "said", text, amount),
    note: op.qty_note,
  };
}

function findStep(ledger: RecipeLedger, ref: string | null | undefined): Step | undefined {
  if (!ref) return undefined;
  return ledger.steps.find((s) => s.id === ref) ?? ledger.steps.find((s) => String(s.order) === ref.replace(/^step\s*/i, ""));
}

/*
 * Content words of a cue or tip, without filler and without words that only
 * say "something changes". "Onion changes colour" says less than "Onion turns
 * golden brown", so the first is redundant once the second is known.
 */
const FILLER = new Set(
  "a an the it its is are be should will until till when then and or of to in on for with should become becomes turn turns turned get gets look looks change changes changed colour color ready done properly little bit".split(" "),
);
function content(b: Bilingual) {
  const text = (b.en || b.hi).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ");
  return new Set(text.split(/\s+/).filter((w) => w && !FILLER.has(w)));
}
const within = (a: Set<string>, b: Set<string>) => [...a].every((w) => b.has(w));

/** Drop cues that another cue on the step already says more precisely. */
export function tidyCues(cues: Bilingual[]): Bilingual[] {
  const sets = cues.map(content);
  return cues.filter((_, i) =>
    !sets.some((other, j) => j !== i && within(sets[i]!, other) && (sets[i]!.size < other.size || j < i)),
  );
}

/** A tip that only repeats the step's own instruction is not a tip. */
const repeatsAction = (tip: Bilingual, action: Bilingual) => within(content(tip), content(action));

const MAX_STEP_SEC = 3 * 3600;
/**
 * Clock times for a step. "now": the cook just did it, and the step before it,
 * if still running, ends here (onions in at 0:00, puree in at 6:20, so the
 * onions took 6:20). "done": its sign was just reached.
 */
function stamp(ledger: RecipeLedger, step: Step, timing: "now" | "done" | null | undefined, now: string) {
  const close = (s: Step) => {
    if (!s.startedAt || s.cueAt) return;
    const sec = Math.round((Date.parse(now) - Date.parse(s.startedAt)) / 1000);
    // Stop the clock either way; keep the time only when it is a real measurement
    // (two steps reported in one breath have no time between them).
    s.cueAt = now;
    if (sec > 0 && sec <= MAX_STEP_SEC) s.timedSec = sec;
  };
  if (timing === "now" && !step.startedAt) {
    const before = ledger.steps.find((s) => s.order === step.order - 1);
    if (before) close(before);
    step.startedAt = now;
  } else if (timing === "done") close(step);
}

const HEATS = new Set(["low", "medium", "high", "off"]);
const DIETS = new Set(["veg", "egg", "nonveg", "vegan", "jain"]);

export function applyOps(input: RecipeLedger, ops: LedgerOp[], now = new Date().toISOString()): ApplyResult {
  const ledger: RecipeLedger = structuredClone(input);
  const changes: string[] = [];
  const created: Record<number, string> = {};

  ops.forEach((op, idx) => {
    switch (op.op) {
      case "cook": {
        const before = ledger.cook.mode;
        if (op.mode === "named" && op.name) {
          ledger.cook = { ...ledger.cook, mode: "named", name: op.name, addressAs: op.address_as ?? `${op.name} ji` };
          changes.push(`Cook: ${op.name}`);
        } else if (op.mode === "anonymous") {
          ledger.cook = { ...ledger.cook, mode: "anonymous", name: null, addressAs: op.address_as ?? "aap" };
          if (before !== "anonymous") changes.push("Cook prefers not to share a name");
        } else if (op.address_as) {
          ledger.cook = { ...ledger.cook, addressAs: op.address_as };
        }
        if (op.gender && op.gender !== ledger.cook.gender) {
          ledger.cook = { ...ledger.cook, gender: op.gender };
          changes.push(`Cook is ${op.gender}`);
        }
        break;
      }
      case "dish": {
        if (op.clear) {
          ledger.dish = { ...ledger.dish, name: { hi: "", en: "" }, region: null, category: null, diet: null, meals: [], tastes: [] };
          for (const q of ledger.openQuestions) if (q.about === "dish" && q.status === "answered") q.status = "open";
          changes.push("Dish cleared (it was wrong)");
          if (!op.hi && !op.en) break;
        }
        ledger.dish.name = bi(op.hi, op.en, ledger.dish.name);
        if (op.region) ledger.dish.region = op.region;
        if (op.category) ledger.dish.category = op.category.toLowerCase();
        if (op.diet && DIETS.has(op.diet)) ledger.dish.diet = op.diet as RecipeLedger["dish"]["diet"];
        if (op.description_hi || op.description_en) ledger.dish.description = bi(op.description_hi, op.description_en, ledger.dish.description);
        if (op.total_time_min != null) ledger.totalTimeMin = op.total_time_min;
        const meals = MEALS.filter((m) => op.meals?.some((v) => v.trim().toLowerCase() === m));
        const tastes = TASTES.filter((t) => op.tastes?.some((v) => v.trim().toLowerCase() === t));
        // An explicit empty list clears the tags (inference takes over); an omitted one keeps them.
        if (meals.length || op.meals?.length === 0) ledger.dish.meals = meals;
        if (tastes.length || op.tastes?.length === 0) ledger.dish.tastes = tastes;
        if (op.hi || op.en) changes.push(`Dish: ${label(ledger.dish.name)}`);
        break;
      }
      case "servings": {
        ledger.servings = {
          count: op.count ?? ledger.servings.count,
          text: op.text ?? ledger.servings.text,
          provenance: op.provenance ?? (op.count != null ? "said" : "estimated"),
        };
        ledger.servings.provenance = honestProvenance(ledger.servings.provenance, ledger.servings.text, ledger.servings.count);
        changes.push(`Servings: ${op.count ?? op.text}`);
        break;
      }
      case "ingredient": {
        const existing = findIngredient(ledger, op.ref, op.hi, op.en);
        const name = bi(op.hi, op.en, existing?.name);
        const quantity = ingredientQuantity(op, name, existing?.quantity);
        if (existing) {
          existing.name = name;
          const changedQuantity = quantity && quantity !== existing.quantity;
          if (changedQuantity) {
            if (quantity.provenance === "missing" && (existing.quantity.provenance !== "missing" || op.qty_unclear)) {
              const q = ledger.openQuestions.find((x) => x.about === "ingredient" && x.refId === existing.id && !x.check && !x.fromBuyers);
              if (q?.status === "answered" || (op.qty_unclear && q?.status === "dismissed")) q.status = "open";
            }
            existing.quantity = quantity;
          }
          if (op.prep_hi || op.prep_en) existing.prep = bi(op.prep_hi, op.prep_en, existing.prep);
          if (op.optional != null) existing.optional = op.optional;
          changes.push(`Updated ${label(existing.name)}${changedQuantity ? `: ${fmtQty(existing)}` : ""}`);
          created[idx] = existing.id;
        } else {
          if (!op.hi && !op.en) break;
          const ing: Ingredient = {
            id: nextId("ing", ledger.ingredients),
            name,
            quantity: quantity ?? { amount: null, unit: null, text: "", provenance: "missing", note: op.qty_note },
            prep: op.prep_hi || op.prep_en ? bi(op.prep_hi, op.prep_en) : null,
            optional: op.optional ?? false,
          };
          ledger.ingredients.push(ing);
          created[idx] = ing.id;
          changes.push(`Added ${label(ing.name)}${ing.quantity.provenance !== "missing" ? `: ${fmtQty(ing)}` : ""}`);
        }
        break;
      }
      case "remove_ingredient": {
        const ing = findIngredient(ledger, op.ref);
        if (ing) {
          ledger.ingredients = ledger.ingredients.filter((i) => i.id !== ing.id);
          for (const s of ledger.steps) s.ingredientIds = s.ingredientIds.filter((x) => x !== ing.id);
          changes.push(`Removed ${label(ing.name)}`);
        }
        break;
      }
      case "step": {
        const ingredientIds = (op.ingredients ?? [])
          .map((r) => findIngredient(ledger, r, r, r)?.id)
          .filter((x): x is string => !!x);
        const utensilIds = (op.utensils ?? [])
          .map((r) => ledger.utensils.find((u) => u.id === r || norm(u.name.en) === norm(r) || norm(u.name.hi) === norm(r))?.id)
          .filter((x): x is string => !!x);
        const cues = (op.cues ?? []).filter((c) => c.hi || c.en).map((c) => bi(c.hi, c.en));
        const heat = op.heat && HEATS.has(op.heat) ? (op.heat as Step["heat"]) : null;
        const existing = findStep(ledger, op.ref);
        if (existing) {
          existing.action = bi(op.hi, op.en, existing.action);
          if (ingredientIds.length) existing.ingredientIds = [...new Set([...existing.ingredientIds, ...ingredientIds])];
          if (utensilIds.length) existing.utensilIds = [...new Set([...existing.utensilIds, ...utensilIds])];
          if (op.duration_sec != null || op.duration_text) {
            existing.durationSec = op.duration_sec ?? existing.durationSec;
            existing.durationText = op.duration_text ?? existing.durationText;
            existing.durationProvenance = honestProvenance(op.duration_provenance ?? "said", existing.durationText, existing.durationSec);
          }
          if (heat) existing.heat = heat;
          for (const c of cues) if (!existing.sensoryCues.some((x) => norm(x.en) === norm(c.en) && norm(x.hi) === norm(c.hi))) existing.sensoryCues.push(c);
          existing.sensoryCues = tidyCues(existing.sensoryCues);
          if (op.tip && (op.tip.hi || op.tip.en)) {
            const tip = bi(op.tip.hi, op.tip.en);
            if (!repeatsAction(tip, existing.action) && !existing.tips.some((t) => within(content(tip), content(t)))) existing.tips.push(tip);
          }
          stamp(ledger, existing, op.timing, now);
          changes.push(`Updated step ${existing.order}`);
          created[idx] = existing.id;
        } else {
          if (!op.hi && !op.en) break;
          const step: Step = {
            id: nextId("step", ledger.steps),
            order: ledger.steps.length + 1,
            action: bi(op.hi, op.en),
            ingredientIds,
            utensilIds,
            durationSec: op.duration_sec,
            durationText: op.duration_text,
            durationProvenance:
              op.duration_sec != null || op.duration_text
                ? honestProvenance(op.duration_provenance ?? "said", op.duration_text, op.duration_sec)
                : "missing",
            heat,
            sensoryCues: tidyCues(cues),
            photos: [],
            tips: op.tip && (op.tip.hi || op.tip.en) ? [bi(op.tip.hi, op.tip.en)].filter((t) => !repeatsAction(t, bi(op.hi, op.en))) : [],
            startedAt: null,
            cueAt: null,
            timedSec: null,
          };
          ledger.steps.push(step);
          stamp(ledger, step, op.timing, now);
          created[idx] = step.id;
          changes.push(`Step ${step.order}: ${label(step.action)}`);
        }
        break;
      }
      case "remove_step": {
        const s = findStep(ledger, op.ref);
        if (s) {
          // Never lose her photos: move them to the neighbouring step, and keep
          // a photo-only step when it is the last one left.
          const i = ledger.steps.indexOf(s);
          const heir = ledger.steps[i - 1] ?? ledger.steps[i + 1];
          if (s.photos.length && !heir) break;
          if (heir) for (const ph of s.photos) heir.photos.push({ ...ph, stepId: heir.id });
          ledger.steps = ledger.steps.filter((x) => x.id !== s.id).map((x, i) => ({ ...x, order: i + 1 }));
          changes.push(`Removed step: ${label(s.action)}`);
        }
        break;
      }
      case "utensil": {
        if (!op.hi && !op.en) break;
        const dup = ledger.utensils.find((u) => (op.en && norm(u.name.en) === norm(op.en)) || (op.hi && norm(u.name.hi) === norm(op.hi)));
        if (dup) {
          dup.name = bi(op.hi, op.en, dup.name);
        } else {
          ledger.utensils.push({ id: nextId("ut", ledger.utensils), name: bi(op.hi, op.en) });
          changes.push(`Utensil: ${op.en ?? op.hi}`);
        }
        break;
      }
      case "tip": {
        if (!op.hi && !op.en) break;
        const step = findStep(ledger, op.step_ref);
        ledger.tips.push({ id: nextId("tip", ledger.tips), text: bi(op.hi, op.en), stepId: step?.id ?? null });
        changes.push(`Tip: ${op.en ?? op.hi}`);
        break;
      }
      case "story": {
        if (!op.hi && !op.en) break;
        const prev = ledger.story ?? { hi: "", en: "" };
        ledger.story = {
          hi: [prev.hi, op.hi].filter(Boolean).join(" "),
          en: [prev.en, op.en].filter(Boolean).join(" "),
        };
        changes.push("Family story noted");
        break;
      }
      case "question": {
        if (!op.hi && !op.en) break;
        ledger.openQuestions.push({
          id: nextId("q", ledger.openQuestions),
          about: op.about,
          refId: op.ref,
          question: bi(op.hi, op.en),
          status: "open",
          askedCount: 0,
        });
        break;
      }
      case "resolve_question": {
        const q = ledger.openQuestions.find((x) => x.id === op.id);
        if (q) q.status = op.status;
        break;
      }
      case "language": {
        ledger.language = op.lang;
        break;
      }
    }
  });

  syncOpenQuestions(ledger);
  if (changes.length || JSON.stringify(input) !== JSON.stringify(ledger)) {
    ledger.version = input.version + 1;
    ledger.updatedAt = now;
  }
  return { ledger: LedgerSchema.parse(ledger), changes, created };
}

export function fmtQty(i: Ingredient): string {
  const q = i.quantity;
  if (q.provenance === "missing") return "?";
  const n = q.amount != null ? `${q.amount}${q.unit ? " " + q.unit : ""}` : "";
  if (n && q.text) return `${n} (${q.text})`;
  return n || q.text;
}

/**
 * Keeps one open question per ingredient whose quantity is missing, and marks
 * questions answered once the gap is filled.
 */
export function syncOpenQuestions(ledger: RecipeLedger) {
  for (const ing of ledger.ingredients) {
    // Kitchen-sense doubts (q.check) are about something else and are settled by the checker.
    const q = ledger.openQuestions.find((x) => x.about === "ingredient" && x.refId === ing.id && !x.check && !x.fromBuyers);
    if (isUnheardQuantityText(ing.quantity.text)) {
      // A number stored beside the placeholder is still hers; only the placeholder goes.
      const gone = ing.quantity.amount == null;
      ing.quantity = { ...ing.quantity, text: "", ...(gone ? { unit: null, provenance: "missing" as const } : {}) };
      if (gone && q?.status === "answered") q.status = "open";
    }
    if (ing.quantity.provenance === "missing") {
      if (!q) {
        const name = ing.name.hi || ing.name.en;
        ledger.openQuestions.push({
          id: nextId("q", ledger.openQuestions),
          about: "ingredient",
          refId: ing.id,
          question: { hi: `${name} कितना डालना है?`, en: `How much ${ing.name.en || ing.name.hi}?` },
          status: "open",
          askedCount: 0,
        } satisfies OpenQuestion);
      }
    } else if (q && (q.status === "open" || q.status === "asked")) {
      q.status = "answered";
    }
  }
  // "How do you know it is done?" is settled once the step says so.
  for (const q of ledger.openQuestions) {
    if (!q.id.startsWith(STEP_DONE_QUESTION) || (q.status !== "open" && q.status !== "asked")) continue;
    const step = ledger.steps.find((s) => s.id === q.refId);
    if (!step) q.status = "dismissed";
    else if (!cookingWithoutEnd(step)) q.status = "answered";
  }
  // Questions about removed ingredients are moot.
  for (const q of ledger.openQuestions) {
    if (q.about === "ingredient" && q.refId && !ledger.ingredients.some((i) => i.id === q.refId) && q.status !== "answered") {
      q.status = "dismissed";
    }
  }
  if (ledger.servings.provenance !== "missing") {
    for (const q of ledger.openQuestions) if (q.about === "servings" && !q.check && !q.fromBuyers && q.status !== "answered") q.status = "answered";
  }
  if (ledger.dish.name.en || ledger.dish.name.hi) {
    for (const q of ledger.openQuestions) if (q.about === "dish" && q.status !== "answered") q.status = "answered";
  }
}
