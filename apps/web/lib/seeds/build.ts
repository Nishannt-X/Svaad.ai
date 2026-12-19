/**
 * A compact way to write the fictional sample archive as real ledgers, so
 * every sample book carries provenance, cues and tips like a captured one.
 */
import { nutritionOfLedger, summarize } from "@svaad/contracts/health";
import type { Provenance, RecipeLedger } from "@svaad/contracts";
import { bi, categories, type Book, type Bi } from "../model";

type Pair = [string, string];
/** [english name, hindi name, her words, provenance, amount?, unit?, prep?] */
export type IngredientRow = [
  string,
  string,
  string,
  Provenance,
  (number | null)?,
  (string | null)?,
  Pair?,
];
export interface StepRow {
  en: string;
  hi: string;
  /** Duration in seconds, when she gave one. */
  sec?: number;
  /** Her words for the time. */
  dur?: string;
  durProv?: Provenance;
  heat?: "low" | "medium" | "high" | "off";
  cues?: Pair[];
  tips?: Pair[];
  /** Indexes into the ingredient list. */
  uses?: number[];
  /** Photo URLs, when a sample has them. */
  photos?: string[];
  /** Seconds Svaad's clock measured for the step. */
  timed?: number;
}
export interface SampleRow {
  id: string;
  title: Pair;
  cookId: string;
  cookName: Pair;
  region: Pair;
  category: keyof typeof categories | string;
  diet: "veg" | "vegan" | "jain" | "egg" | "nonveg";
  art: string;
  price: number;
  cooked: number;
  sales: number;
  story: Pair;
  description: Pair;
  servings: { count: number | null; text: string; prov: Provenance };
  totalMin: number | null;
  language?: "hi" | "en" | "hinglish";
  addressAs?: string;
  ingredients: IngredientRow[];
  utensils?: Pair[];
  steps: StepRow[];
  tips?: Pair[];
  parentId?: string;
  variation?: Pair;
  collections?: string[];
  publishedAt: string;
}

const p = (x: Pair | undefined): Bi | null => (x ? bi(x[0], x[1]) : null);

export function sample(row: SampleRow): Book {
  const ingredients = row.ingredients.map(
    ([en, hi, words, prov, amount = null, unit = null, prep], i) => ({
      id: `${row.id}-i${i + 1}`,
      name: bi(en, hi),
      quantity: {
        amount,
        unit,
        text: words,
        provenance: prov,
        note: null,
      },
      prep: p(prep),
      optional: false,
    }),
  );
  const steps = row.steps.map((s, i) => ({
    id: `${row.id}-s${i + 1}`,
    order: i + 1,
    action: bi(s.en, s.hi),
    ingredientIds: (s.uses || []).map((n) => ingredients[n]?.id).filter(Boolean),
    utensilIds: [],
    durationSec: s.sec ?? null,
    durationText: s.dur ?? null,
    durationProvenance: s.durProv ?? (s.sec ? "said" : "missing"),
    heat: s.heat ?? null,
    sensoryCues: (s.cues || []).map(([en, hi]) => bi(en, hi)),
    photos: (s.photos || []).map((url, k) => ({
      id: `${row.id}-s${i + 1}-p${k}`,
      key: url,
      url,
      stepId: `${row.id}-s${i + 1}`,
      caption: null,
      source: "cook" as const,
      takenAt: row.publishedAt,
    })),
    tips: (s.tips || []).map(([en, hi]) => bi(en, hi)),
    startedAt: null,
    cueAt: null,
    timedSec: s.timed ?? null,
  }));
  const ledger: RecipeLedger = {
    id: row.id,
    version: 1,
    status: "complete",
    dish: {
      name: bi(row.title[0], row.title[1]),
      region: row.region[0],
      category: row.category,
      diet: row.diet,
      description: bi(row.description[0], row.description[1]),
      // Left empty so the fridge finder works the tags out (cravings.ts).
      meals: [],
      tastes: [],
    },
    servings: {
      count: row.servings.count,
      text: row.servings.text,
      provenance: row.servings.prov,
    },
    cook: {
      mode: "named",
      name: row.cookName[0],
      addressAs: row.addressAs || row.cookName[0].split(" ")[0] + " ji",
      gender: "unknown",
      userId: row.cookId,
    },
    language: row.language || "hinglish",
    ingredients,
    utensils: (row.utensils || []).map(([en, hi], i) => ({
      id: `${row.id}-u${i + 1}`,
      name: bi(en, hi),
    })),
    steps,
    openQuestions: [],
    tips: (row.tips || []).map(([en, hi], i) => ({
      id: `${row.id}-t${i + 1}`,
      text: bi(en, hi),
      stepId: null,
    })),
    story: bi(row.story[0], row.story[1]),
    totalTimeMin: row.totalMin,
    createdAt: row.publishedAt,
    updatedAt: row.publishedAt,
  };
  return {
    id: row.id,
    ledger,
    ownerId: row.cookId,
    cookId: row.cookId,
    cookName: bi(row.cookName[0], row.cookName[1]),
    region: bi(row.region[0], row.region[1]),
    category: categories[row.category] || bi(row.category),
    visibility: "public",
    price: row.price,
    listingId: "l-" + row.id,
    art: row.art,
    cookedCount: row.cooked,
    salesCount: row.sales,
    parentId: row.parentId,
    variation: p(row.variation) || undefined,
    collections: row.collections || [],
    publishedAt: row.publishedAt,
    access: "viewer",
    unlocked: row.price === 0,
    health: summarize(nutritionOfLedger(ledger)),
    sample: true,
  };
}
