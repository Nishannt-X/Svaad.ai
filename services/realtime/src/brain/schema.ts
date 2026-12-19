/**
 * The structured decision the brain produces on every turn.
 *
 * The model writes one JSON object. Keys come in a fixed order so the spoken
 * reply (`say`) streams out early and TTS can start before the ledger
 * operations finish generating.
 */
import { z } from "zod";

const str = z.string().nullish().transform((v) => (v == null ? null : v.trim() || null));
const num = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((v) => {
    if (v == null || v === "") return null;
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  });
const provenance = z
  .string()
  .nullish()
  .transform((v) => (v === "said" || v === "seen" || v === "estimated" || v === "missing" ? v : null));

const BiText = z.object({ hi: str, en: str });

export const CookOp = z.object({
  op: z.literal("cook"),
  mode: z.enum(["named", "anonymous"]).nullish().catch(null),
  name: str,
  address_as: str,
  gender: z.enum(["female", "male"]).nullish().catch(null),
});

export const DishOp = z.object({
  op: z.literal("dish"),
  /** The recorded dish was wrong: forget it (the cook said so). */
  clear: z.boolean().nullish(),
  hi: str,
  en: str,
  region: str,
  category: str,
  diet: str,
  description_hi: str.optional(),
  description_en: str.optional(),
  total_time_min: num.optional(),
  /** Hidden suggestion tags (scribe only); unknown values are dropped when applied. */
  meals: z.array(z.string()).nullish(),
  tastes: z.array(z.string()).nullish(),
});

export const ServingsOp = z.object({
  op: z.literal("servings"),
  count: num,
  text: str,
  provenance,
});

export const IngredientOp = z.object({
  op: z.literal("ingredient"),
  /** Existing ingredient id to update, or null/absent to add a new one. */
  ref: str,
  hi: str,
  en: str,
  amount: num,
  unit: str,
  qty_text: str,
  provenance,
  /**
   * The cook tried to give or correct this amount, but it was not understood.
   * A stored amount goes back to missing and its question opens again.
   */
  qty_unclear: z.boolean().nullish().catch(null),
  qty_note: str,
  prep_hi: str,
  prep_en: str,
  optional: z.boolean().nullish(),
});

export const RemoveIngredientOp = z.object({ op: z.literal("remove_ingredient"), ref: z.string() });

export const StepOp = z.object({
  op: z.literal("step"),
  /** Existing step id to update, or null to append a new step. */
  ref: str,
  hi: str,
  en: str,
  /** Ingredient ids or names used in this step. */
  ingredients: z.array(z.string()).nullish(),
  utensils: z.array(z.string()).nullish(),
  duration_sec: num,
  duration_text: str,
  duration_provenance: provenance,
  heat: str,
  cues: z.array(BiText).nullish(),
  tip: BiText.nullish(),
  /** "now": the cook just did this step; "done": its sign was just reached. Svaad's clock times it. */
  timing: z.enum(["now", "done"]).nullish().catch(null),
});

export const RemoveStepOp = z.object({ op: z.literal("remove_step"), ref: z.string() });
export const UtensilOp = z.object({ op: z.literal("utensil"), hi: str, en: str });
export const TipOp = z.object({ op: z.literal("tip"), hi: str, en: str, step_ref: str });
export const StoryOp = z.object({ op: z.literal("story"), hi: str, en: str });
export const QuestionOp = z.object({
  op: z.literal("question"),
  about: z.enum(["dish", "servings", "ingredient", "step", "utensil", "other"]).catch("other"),
  ref: str,
  hi: str,
  en: str,
});
export const ResolveQuestionOp = z.object({
  op: z.literal("resolve_question"),
  id: z.string(),
  status: z.enum(["answered", "dismissed"]).catch("answered"),
});
export const LanguageOp = z.object({ op: z.literal("language"), lang: z.enum(["hi", "en", "hinglish"]) });

export const LedgerOp = z.discriminatedUnion("op", [
  CookOp,
  DishOp,
  ServingsOp,
  IngredientOp,
  RemoveIngredientOp,
  StepOp,
  RemoveStepOp,
  UtensilOp,
  TipOp,
  StoryOp,
  QuestionOp,
  ResolveQuestionOp,
  LanguageOp,
]);
export type LedgerOp = z.infer<typeof LedgerOp>;

export const AskTopic = z.enum([
  "name",
  "dish",
  "servings",
  "ingredients",
  "quantity",
  "step",
  "duration",
  "heat",
  "utensil",
  "cue",
  "story",
  "other",
]);
export type AskTopic = z.infer<typeof AskTopic>;

export const Decision = z.object({
  /** Short English gist of what the cook meant (for logs and the eval). */
  heard: z.string().default(""),
  action: z.enum(["speak", "silent"]).catch("speak"),
  say: z.string().default(""),
  lang: z.enum(["hi", "en", "hinglish"]).catch("hi"),
  intent: z
    .enum(["greet", "ask", "acknowledge", "confirm", "camera", "answer", "wrap_up", "guide"])
    .catch("acknowledge"),
  /** What `say` asks for, if it asks something. Used to never ask the same thing twice. */
  asks: z
    .object({ about: AskTopic.catch("other"), ref: str })
    .nullish()
    .transform((v) => v ?? null),
  camera: z
    .object({ reason: z.string(), step_ref: str })
    .nullish()
    .transform((v) => v ?? null),
  photo: z
    .object({ step_ref: str, caption_hi: str, caption_en: str })
    .nullish()
    .transform((v) => v ?? null),
  timer: z
    .object({ seconds: num, label_hi: str, label_en: str })
    .nullish()
    .transform((v) => v ?? null),
  /** Raw ops; each is validated separately so one bad op does not drop the rest. */
  ops: z.array(z.unknown()).nullish().transform((v) => v ?? []),
  end_session: z.boolean().nullish().transform((v) => v ?? false),
  skip_clarification: z.boolean().nullish().transform((v) => v ?? false),
  /** Cook-memory facts this reply used (ids from WHAT YOU KNOW ABOUT THIS COOK). */
  memory_used: z
    .array(z.string())
    .nullish()
    .catch(null)
    .transform((v) => v ?? []),
});
export type Decision = z.infer<typeof Decision>;

/** Parse ops one by one; return the valid ones and the errors for logging. */
export function parseOps(raw: unknown[]): { ops: LedgerOp[]; errors: string[] } {
  const ops: LedgerOp[] = [];
  const errors: string[] = [];
  for (const r of raw) {
    const p = LedgerOp.safeParse(r);
    if (p.success) ops.push(p.data);
    else errors.push(`${JSON.stringify(r).slice(0, 160)}: ${p.error.issues[0]?.message ?? "invalid"}`);
  }
  return { ops, errors };
}
