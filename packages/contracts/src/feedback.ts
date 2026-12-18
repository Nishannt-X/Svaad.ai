/**
 * Feedback from people who cooked a recipe, turned into questions for the
 * cook. Pure functions shared by the service (which adds one model call to
 * word and merge the questions) and the browser's demo mode.
 *
 * Rules:
 * - Grouping is deterministic: by what a signal is about (ingredient, step,
 *   servings, or the same words) and by kind.
 * - Buyer identity never enters here; callers pass Feedback, which has none.
 * - Nothing fills an amount. An answer is the cook's own words, marked "said".
 */
import type { Bilingual, Evidence, OpenQuestion, RecipeLedger } from "./ledger";
import { CreateFeedbackRequest, type Feedback, type FeedbackAbout, type FeedbackDigest, type FeedbackTag, type FeedbackTheme } from "./rest";

/** Free text may be quoted back to the cook. Strip common contact details first. */
export function redactContacts(text: string) {
  return text
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email]")
    .replace(/(?:\+?\p{N}[\s().-]*){7,}\p{N}/gu, "[phone]")
    .replace(/https?:\/\/\S+|www\.\S+|@[\w.]+/gi, "[link]");
}

/** Both demo and service check references against the recipe being cooked. */
export function prepareFeedback(l: RecipeLedger, input: CreateFeedbackRequest, id: string, now = new Date().toISOString()): Feedback {
  const data = CreateFeedbackRequest.parse(input);
  const text = redactContacts(data.text.trim());
  const tags = [...new Set(data.tags ?? [])];
  if (data.stepId != null && !l.steps.some((s) => s.id === data.stepId)) throw Error("Unknown step");
  if (data.ingredientId != null && !l.ingredients.some((i) => i.id === data.ingredientId)) throw Error("Unknown ingredient");
  if (data.kind === "unclear" && !data.stepId && !data.ingredientId) throw Error("Choose an unclear step or ingredient");
  const report = data.kind === "taste" || data.kind === "praise";
  if (!text && data.kind !== "unclear" && !(report && tags.length)) throw Error("Add a note or select a reaction");
  if (!report && tags.length) throw Error("Tags belong to a taste report");
  return {
    id, recipeId: l.id, kind: data.kind, text, tags, at: now,
    stepId: data.stepId ?? null, ingredientId: data.ingredientId ?? null, sessionId: data.sessionId ?? null,
  };
}

/** Only pass this buyer's earlier signals for this recipe. Retries do not count. */
export function feedbackRepeat(items: Feedback[], next: Feedback) {
  const recent = items.filter((f) => Date.parse(next.at) - Date.parse(f.at) < 3_600_000);
  const repeated = recent.find((f) => f.kind === next.kind && f.ingredientId === next.ingredientId &&
    f.stepId === next.stepId && f.text === next.text && [...(f.tags ?? [])].sort().join() === [...(next.tags ?? [])].sort().join());
  if (!repeated && recent.length >= 20) throw Error("Too many reports for this recipe. Please try again in an hour.");
  return repeated;
}

/** What the cook decided about a theme, kept next to the feedback. */
export interface ThemeDecision {
  status: "answered" | "dismissed";
  at: string;
  answer?: string;
}

/** A model's wording for one or more groups merged into one question. */
export interface ThemeWording {
  ids: string[];
  question: Bilingual;
}

/** Per-recipe state: decisions, and the cached wording for one set of feedback. */
export interface FeedbackState {
  recipeId: string;
  decisions: Record<string, ThemeDecision>;
  /** Wording cached for `key` (feedback count and last id), so a digest costs one model call per change. */
  wording?: { key: string; items: ThemeWording[] } | null;
}

/** One deterministic group, before wording. */
export interface FeedbackGroup {
  id: string;
  kind: FeedbackTheme["kind"];
  about: FeedbackAbout;
  refId: string | null;
  count: number;
  /** Every distinct text, newest first (for the model and for examples). */
  texts: string[];
  lastAt: string;
}

const THEME_KINDS = new Set(["question", "unclear", "problem"]);
const isDevanagari = (s: string) => /[ऀ-ॿ]/.test(s);

/** Lowercased letters only, for matching repeated words. */
export function normText(s: string) {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim()
    .slice(0, 80);
}

function hash(s: string) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** The cache key for a set of feedback: changes whenever a signal is added. */
export function feedbackKey(items: Feedback[]) {
  const last = items.reduce<Feedback | null>((a, f) => (!a || f.at > a.at || (f.at === a.at && f.id > a.id) ? f : a), null);
  return `${items.length}:${last?.id ?? "none"}`;
}

const SERVINGS = /\b(serve|serves|servings|people|persons)\b|कितने लोग|लोगों के लिए|kitne log/i;

/** What a signal is about, checked against the recipe (an unknown id counts as "other"). */
export function aboutOf(f: Feedback, l: RecipeLedger): { about: FeedbackAbout; refId: string | null } {
  if (f.ingredientId && l.ingredients.some((i) => i.id === f.ingredientId)) return { about: "ingredient", refId: f.ingredientId };
  if (f.stepId && l.steps.some((s) => s.id === f.stepId)) return { about: "step", refId: f.stepId };
  if (SERVINGS.test(f.text)) return { about: "servings", refId: null };
  return { about: "other", refId: null };
}

/**
 * Groups the doubts (question, unclear, problem) deterministically. A
 * question and an "unclear" tap about the same thing ask the cook the same
 * thing, so they share a group; problems stay apart. Free text about nothing
 * in particular groups by its words.
 */
export function groupFeedback(items: Feedback[], l: RecipeLedger): FeedbackGroup[] {
  const groups = new Map<string, FeedbackGroup & { kinds: Set<string> }>();
  const sorted = [...items].sort((a, b) => b.at.localeCompare(a.at));
  for (const f of sorted) {
    if (!THEME_KINDS.has(f.kind)) continue;
    const { about, refId } = aboutOf(f, l);
    const text = f.text.trim();
    if (about === "other" && !text) continue;
    // A substitution question must never turn into a request for an amount.
    const cls = f.kind === "problem" ? "p" : about === "ingredient" && text ? "q_" + hash(normText(text)) : "q";
    const what = refId ?? (about === "servings" ? "servings" : hash(normText(text)));
    const id = `fb_${about}_${what}_${cls}`;
    let g = groups.get(id);
    if (!g) {
      g = { id, kind: f.kind === "problem" ? "problem" : "question", about, refId, count: 0, texts: [], lastAt: f.at, kinds: new Set() };
      groups.set(id, g);
    }
    g.count++;
    g.kinds.add(f.kind);
    if (text && !g.texts.some((t) => normText(t) === normText(text))) g.texts.push(text);
  }
  return [...groups.values()]
    .map<FeedbackGroup>(({ kinds, ...g }) => ({ ...g, kind: g.kind === "problem" ? "problem" : kinds.has("question") ? ("question" as const) : ("unclear" as const) }))
    .sort((a, b) => b.count - a.count || b.lastAt.localeCompare(a.lastAt));
}

const short = (s: string, n = 60) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

/** The question Svaad would ask her when no model wording is available. */
export function defaultQuestion(g: FeedbackGroup, l: RecipeLedger): Bilingual {
  // Svaad speaks gender-neutrally until the cook has said otherwise.
  const v = l.cook.gender === "female" ? "ती" : "ते";
  if (g.about === "ingredient") {

    const ing = l.ingredients.find((i) => i.id === g.refId);
    const en = ing?.name.en || ing?.name.hi || "this ingredient";
    const hi = ing?.name.hi || ing?.name.en || "इस चीज़";
    if (g.texts.length) return {
      en: `People who cooked this asked about ${en}. What should they know about using it?`,
      hi: `लोगों ने ${hi} के बारे में पूछा है। इसका इस्तेमाल करते वक़्त क्या ध्यान रखना चाहिए?`,
    };
    return {
      en: `People who cooked your recipe asked about the ${en}. How much do you put in, and how do you judge it?`,
      hi: `आपकी रेसिपी बनाने वालों ने ${hi} के बारे में पूछा है। आप कितना डाल${v} हैं, और अंदाज़ा कैसे लगा${v} हैं?`,
    };
  }
  if (g.about === "step") {
    const s = l.steps.find((x) => x.id === g.refId);
    const n = s?.order ?? "";
    const en = short(s?.action.en || s?.action.hi || "");
    const hi = short(s?.action.hi || s?.action.en || "");
    if (g.kind === "problem")
      return {
        en: `Some people had trouble at step ${n} ("${en}"). Is there something they should know?`,
        hi: `कुछ लोगों को कदम ${n} ("${hi}") में दिक्कत हुई। उन्हें क्या ध्यान रखना चाहिए?`,
      };
    return {
      en: `People found step ${n} unclear ("${en}"). Could you say a little more about how you do it?`,
      hi: `लोगों को कदम ${n} ("${hi}") ठीक से समझ नहीं आया। आप इसे कैसे कर${v} हैं, थोड़ा और बताएँगे?`,
    };
  }
  if (g.about === "servings") return { en: "People asked how many this recipe serves. How many people is it for?", hi: `लोगों ने पूछा है कि यह कितने लोगों के लिए है। आप कितने लोगों के लिए बना${v} हैं?` };
  return {
    en: "Someone had a question about this recipe. Please check their note on the review page.",
    hi: "किसी ने इस रेसिपी के बारे में पूछा है। जाँच पन्ने पर उनका सवाल देखिए।",
  };
}

export interface BuiltTheme extends FeedbackTheme {
  /** The deterministic groups merged into this theme. */
  members: string[];
}

/**
 * Themes for the cook: groups, merged and worded by the model's wording when
 * given (unknown ids ignored, every group used at most once), otherwise with
 * the default question. Each theme carries the cook's decision, if any.
 */
export function buildThemes(groups: FeedbackGroup[], l: RecipeLedger, decisions: Record<string, ThemeDecision>, wording: ThemeWording[] = []): BuiltTheme[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const used = new Set<string>();
  const out: BuiltTheme[] = [];
  const make = (members: FeedbackGroup[], question: Bilingual | null): BuiltTheme => {
    const lead = [...members].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))[0]!;
    const withRef = members.find((g) => g.refId) ?? lead;
    const texts = members.flatMap((g) => g.texts);
    const examples: string[] = [];
    for (const t of texts) if (examples.length < 3 && !examples.some((e) => normText(e) === normText(t))) examples.push(short(t, 140));
    const ids = members.map((g) => g.id);
    const decision = ids.every((id) => decisions[id]) ? decisions[lead.id] : undefined;
    const kind = members.some((g) => g.kind === "question") ? "question" : members.every((g) => g.kind === "problem") ? "problem" : lead.kind;
    return {
      id: lead.id,
      kind,
      about: withRef.about,
      refId: withRef.refId,
      question: question ?? defaultQuestion(lead, l),
      count: members.reduce((n, g) => n + g.count, 0),
      examples,
      status: decision?.status ?? "open",
      lastAt: members.map((g) => g.lastAt).sort().at(-1)!,
      answeredAt: decision?.at ?? null,
      members: ids,
    };
  };
  for (const w of wording) {
    const members = [...new Set(w.ids)].filter((id) => byId.has(id) && !used.has(id)).map((id) => byId.get(id)!);
    // Only merge similar free text. Preserve exact ingredient questions and settled decisions.
    const first = members[0];
    if (!first || first.about === "ingredient" || members.some((g) => g.about !== first.about ||
      g.refId !== first.refId || g.kind !== first.kind || decisions[g.id])) continue;
    members.forEach((g) => used.add(g.id));
    out.push(make(members, w.question));
  }
  for (const g of groups) if (!used.has(g.id)) out.push(make([g], null));
  return out.sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || b.count - a.count || b.lastAt.localeCompare(a.lastAt));
}

/** The digest the cook sees: themes plus plain taste counts, without any buyer identity. */
export function buildDigest(recipeId: string, items: Feedback[], l: RecipeLedger, state: FeedbackState | null, wording: ThemeWording[] | null, now = new Date().toISOString()): Omit<FeedbackDigest, "themes"> & { themes: BuiltTheme[] } {
  const themes = buildThemes(groupFeedback(items, l), l, state?.decisions ?? {}, wording ?? []);
  const reports = items.filter((f) => f.kind === "taste" || f.kind === "praise");
  const counts = new Map<FeedbackTag, number>();
  for (const f of reports) for (const t of new Set(f.tags ?? [])) counts.set(t, (counts.get(t) ?? 0) + 1);
  const notes = [...reports]
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((f) => f.text.trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((t) => short(t, 140));
  return {
    recipeId,
    reports: reports.length,
    tags: [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count),
    notes,
    themes,
    openCount: themes.filter((t) => t.status === "open").length,
    total: items.length,
    wording: wording?.length ? "model" : "rules",
    updatedAt: now,
  };
}

/** Strips the internal member list before a digest leaves the service. */
export function publicDigest(d: Omit<FeedbackDigest, "themes"> & { themes: (FeedbackTheme & { members?: string[] })[] }): FeedbackDigest {
  return { ...d, themes: d.themes.map(({ members: _m, ...t }) => t) };
}

/**
 * Adds the open buyer themes to a recipe as open questions, so the next
 * recording session asks them at a quiet moment. Never asks twice: a
 * question with that id stays in the ledger once asked, answered or skipped,
 * and nothing is added for an item that already has a question open.
 */
export function withBuyerQuestions(l: RecipeLedger, themes: FeedbackTheme[]): { ledger: RecipeLedger; added: string[] } {
  const added: string[] = [];
  const ledger = structuredClone(l);
  for (const t of themes) {
    if (t.status !== "open") continue;
    if (ledger.openQuestions.some((q) => q.id === t.id)) continue;
    if (t.refId && !ledger.ingredients.some((i) => i.id === t.refId) && !ledger.steps.some((s) => s.id === t.refId)) continue;
    if (t.refId && ledger.openQuestions.some((q) => q.refId === t.refId && (q.status === "open" || q.status === "asked"))) continue;
    ledger.openQuestions.push({
      id: t.id,
      about: t.about,
      refId: t.refId,
      question: t.question,
      status: "open",
      askedCount: 0,
      fromBuyers: { count: t.count, members: (t as BuiltTheme).members },
    } satisfies OpenQuestion);
    added.push(t.id);
  }
  return { ledger: added.length ? ledger : l, added };
}

/** Ids of buyer questions the cook answered or skipped in a recording session. */
export function settledBuyerQuestions(l: RecipeLedger): { id: string; status: "answered" | "dismissed" }[] {
  return l.openQuestions
    .filter((q) => q.fromBuyers && (q.status === "answered" || q.status === "dismissed"))
    .map((q) => ({ id: q.id, status: q.status as "answered" | "dismissed" }));
}

/**
 * The cook answers a theme in her own words (review page). Her words go into
 * the recipe marked "said", with evidence from the cook. An amount she said
 * earlier (or one seen on camera) is never overwritten: her answer is added
 * as a note. No number is read out of her words.
 */
export function applyCookAnswer(l: RecipeLedger, theme: Pick<FeedbackTheme, "id" | "about" | "refId">, words: string, now = new Date().toISOString(), quantity = false): RecipeLedger {
  const text = words.trim();
  const ledger = structuredClone(l);
  if (!text) return ledger;
  const evidence: Evidence = { sessionId: null, t: null, words: text, frameKey: null, via: "cook", at: now };
  const bi: Bilingual = isDevanagari(text) ? { hi: text, en: "" } : { hi: "", en: text };
  const ing = theme.about === "ingredient" ? ledger.ingredients.find((i) => i.id === theme.refId) : undefined;
  const step = theme.about === "step" ? ledger.steps.find((s) => s.id === theme.refId) : undefined;
  if (ing && quantity) {
    const q = ing.quantity;
    if (q.provenance === "said" || q.provenance === "seen") {
      ing.quantity = { ...q, note: [q.note, `Cook added: ${text}`].filter(Boolean).join("; ") };
    } else {
      ing.quantity = { ...q, amount: null, unit: null, text, provenance: "said", evidence };
    }
  } else if (step) {
    step.tips.push(bi);
    step.evidence = evidence;
  } else if (theme.about === "servings" && ledger.servings.provenance !== "said") {
    ledger.servings = { count: null, text, provenance: "said" };
  } else {
    let n = ledger.tips.length + 1;
    while (ledger.tips.some((t) => t.id === `tip_${n}`)) n++;
    ledger.tips.push({ id: `tip_${n}`, text: bi, stepId: null });
  }
  for (const q of ledger.openQuestions) {
    if (q.id !== theme.id || !q.fromBuyers) continue;
    q.status = "answered";
    q.fromBuyers.evidence = evidence;
  }
  ledger.updatedAt = now;
  return ledger;
}
