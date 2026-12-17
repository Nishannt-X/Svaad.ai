/**
 * Hard rules for a recipe report, checked in code rather than trusted to a
 * model. The investigator's submit tool rejects a report that breaks them
 * (so the agent must fix it), and the auditor reports them as code issues.
 *
 * Why these rules: in test runs the agents "passed" softer checks by
 * relabelling ("salt to taste" marked as said), dropped questions they could
 * not answer, and left heard-versus-seen disagreements about what an
 * ingredient is without settling them. A rule in code cannot be talked round.
 *
 * Also here: deterministic repairs (evidence times snapped to the real event,
 * photo times moved onto a frame that shows the food), which are cheaper and
 * more reliable than another agent round.
 */
import { fmtTime, type TimelineEvent } from "./timeline";

/** Words that mean "no real amount was given". */
const VAGUE = /(taste|स्वाद|according|अनुसार|थोड़ा|थोड़ी|थोड़े|a little|little bit|some\b|as needed|as required|ज़रूरत|जरूरत|इतना|इतनी|इतने|enough|handful)/i;
export const isVague = (q: string | null | undefined) => !q || VAGUE.test(q);
const hasNumber = (q: string | null | undefined) =>
  !!q && /(\d|एक|दो|तीन|चार|पाँच|पांच|आधा|आधी|डेढ़|one|two|three|four|five|half|quarter|fourth|pinch|चुटकी)/i.test(q);

const STOP = new Set([
  "the", "and", "with", "for", "of", "a", "an", "to", "in", "is", "it", "or",
  "powder", "seeds", "seed", "fresh", "whole", "water", "leaves", "leaf", "green", "dried", "chopped",
  "black", "red", "white", "small", "big", "cooking", "finely", "ground", "piece", "stick", "paste", "masala", "मसाला", "पाउडर", "पत्ती", "पत्ते",
]);
export const norm = (s: string) => s.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
/** Content words of a name. Short Devanagari words ("घी") count; short Latin words are mostly filler. */
export const words = (s: string) => norm(s).split(" ").filter((w) => !STOP.has(w) && (w.length > 2 || (/[^\x00-\x7f]/.test(w) && w.length > 1)));

export function eventText(e: TimelineEvent) {
  if (e.kind === "heard") return e.text;
  if (e.kind === "looked") return `${e.question} ${e.answer}`;
  const o = e.obs;
  return [o.vessel, ...(o.contents ?? []), o.state, o.action, ...(o.added ?? []).map((a) => `${a.item} ${a.amount_seen ?? ""}`), o.hands, o.cue, o.text_on_screen].filter(Boolean).join(" ");
}
export const mentions = (e: TimelineEvent, terms: string[]) => {
  const t = norm(eventText(e));
  return terms.some((w) => t.includes(w));
};

/** Confidence a look reported, parsed from "... (confidence 0.8)". */
export const lookConfidence = (answer: string) => Number(answer.match(/confidence\s*([\d.]+)/)?.[1] ?? 0);

/** "4:23", "4:23.5" or "263" → seconds. Tool inputs use this so minutes and seconds cannot be confused. */
export function parseTime(s: string | number): number {
  if (typeof s === "number") return s;
  const m = s.trim().match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const n = Number(s);
  if (Number.isFinite(n)) return n;
  throw new Error(`Bad time "${s}": use m:ss, e.g. "4:23"`);
}

/** Minimal shapes so this module does not import the investigator (no cycle). */
type Ev = { t: number; source: "heard" | "seen" | "looked"; detail: string };
type Ing = { hi: string; en: string; quantity: string | null; provenance: "said" | "seen" | "estimated" | "missing"; evidence: Ev[] };
type Mismatch = { t: number; kind?: "identity" | "amount" | "other"; heard: string; seen: string; resolution: string; settled_by?: { how: "look" | "doubt" | "speech" | "context"; t?: number | null } | null };
type Doubt = { t: number | null; question_hi: string; question_en: string; why: string };
type Step = { t: number; photo_t: number | null; cues: { hi: string; en: string; source: string; t: number }[] };
export type ReportLike = { ingredients: Ing[]; steps: Step[]; mismatches: (Mismatch & Record<string, unknown>)[]; doubts: Doubt[] };

/**
 * Rules a report must meet before it is accepted. Returns readable errors,
 * each saying what to change; an empty list means the report is acceptable.
 */
export function ruleErrors(r: ReportLike, timeline: TimelineEvent[]): string[] {
  const errs: string[] = [];
  r.ingredients.forEach((i, n) => {
    const at = `ingredients[${n}] ${i.en}`;
    const src = new Set(i.evidence.map((e) => e.source));
    if (i.provenance === "said") {
      // A number anywhere counts ("½ spoon + a little at the end"); words that admit it was seen or guessed do not.
      if (!hasNumber(i.quantity) || /(approx|seen|लगभग|अंदाज़|estimate)/i.test(i.quantity ?? ""))
        errs.push(`${at}: "${i.quantity}" is not an amount she stated, so provenance cannot be "said". Use "estimated" (keep her words), or "seen" if the camera showed the amount (cite that seen/looked event).`);
      else if (!src.has("heard")) errs.push(`${at}: provenance "said" needs heard evidence (the time she said the amount).`);
    }
    if (i.provenance === "seen" && !src.has("seen") && !src.has("looked"))
      errs.push(`${at}: provenance "seen" needs seen or looked evidence.`);
    if (i.provenance === "missing" && i.quantity && !isVague(i.quantity))
      errs.push(`${at}: provenance "missing" but a quantity "${i.quantity}" is given; either it was said/seen (cite it) or leave quantity null.`);
  });

  const looks = timeline.filter((e): e is Extract<TimelineEvent, { kind: "looked" }> => e.kind === "looked");
  r.mismatches.forEach((m, n) => {
    if (m.kind !== "identity") return;
    const at = `mismatches[${n}] (${fmtTime(m.t)}: heard "${m.heard}" vs seen "${m.seen}")`;
    const how = m.settled_by?.how;
    if (how === "look") {
      const lt = m.settled_by?.t;
      const ok = lt != null && looks.some((l) => Math.abs(l.t - lt) <= 2 && lookConfidence(l.answer) >= 0.75);
      if (!ok) errs.push(`${at}: settled_by look needs settled_by.t = the time of a look_again answer with confidence ≥ 0.75. Look again, or ask the cook (add a doubt and set settled_by.how = "doubt").`);
    } else if (how === "doubt") {
      const ok = r.doubts.some((d) => d.t != null && Math.abs(d.t - m.t) <= 60);
      if (!ok) errs.push(`${at}: settled_by doubt, but no doubt within 60 s of ${fmtTime(m.t)}. Add the question for the cook with that time.`);
    } else {
      errs.push(`${at}: what an ingredient IS cannot be settled by speech or context alone when the camera disagrees. Settle it with a confident look_again, or ask the cook (doubt).`);
    }
  });
  return errs;
}

/** Sightings of an amount being added that the report keeps no trace of (no seen/looked evidence on the ingredient). */
export function clashes(r: ReportLike, timeline: TimelineEvent[]) {
  const out: { ingredient: string; quantity: string | null; provenance: string; sightings: string[] }[] = [];
  for (const i of r.ingredients) {
    if (i.provenance === "said" && hasNumber(i.quantity)) continue; // a stated amount wins
    if (i.evidence.some((e) => e.source === "seen" || e.source === "looked")) continue; // the seen amount is already on record
    const terms = [...words(i.en), ...words(i.hi)];
    if (!terms.length) continue;
    const sightings = timeline.flatMap((e) =>
      e.kind === "seen"
        ? (e.obs.added ?? []).filter((a) => a.amount_seen && terms.some((w) => words(a.item).includes(w))).map((a) => `${fmtTime(e.t)}: ${a.item} (${a.amount_seen})`)
        : [],
    );
    if (sightings.length) out.push({ ingredient: i.en, quantity: i.quantity, provenance: i.provenance, sightings });
  }
  return out;
}

/** Deterministic repairs. Returns a new report and a note per change. */
export function repair<R extends ReportLike>(r: R, timeline: TimelineEvent[]): { report: R; repairs: string[] } {
  const repairs: string[] = [];
  const out = structuredClone(r);

  // 1. Evidence times: if nothing of that source near the cited time mentions the item,
  //    but such an event exists within 20 s, move the time onto it.
  for (const i of out.ingredients) {
    const terms = [...words(i.en), ...words(i.hi)];
    if (!terms.length) continue;
    for (const e of i.evidence) {
      const same = timeline.filter((x) => x.kind === e.source && mentions(x, terms));
      if (same.some((x) => Math.abs(x.t - e.t) <= 6)) continue;
      const best = same.filter((x) => Math.abs(x.t - e.t) <= 20).sort((a, b) => Math.abs(a.t - e.t) - Math.abs(b.t - e.t))[0];
      if (best) {
        repairs.push(`evidence ${i.en} ${e.source} ${fmtTime(e.t)} → ${fmtTime(best.t)}`);
        e.t = best.t;
      }
    }
  }

  // 2. Photos: each step's photo must land on a useful frame (food visible) inside the step's window.
  const frames = timeline.filter((e): e is Extract<TimelineEvent, { kind: "seen" }> => e.kind === "seen" && e.obs.useful && (e.obs.contents?.length ?? 0) > 0);
  const steps = [...out.steps].sort((a, b) => a.t - b.t);
  const lastT = timeline.at(-1)?.t ?? Infinity;
  steps.forEach((s, n) => {
    const from = s.t - 3;
    const to = (steps[n + 1]?.t ?? lastT) + 1;
    const inWindow = frames.filter((f) => f.t >= from && f.t <= to);
    if (!inWindow.length) return;
    const want = s.photo_t ?? (from + to) / 2;
    if (s.photo_t != null && inWindow.some((f) => Math.abs(f.t - s.photo_t!) <= 1.5)) return;
    // Prefer frames where something is happening (an addition or an action), then nearness to the chosen time.
    const score = (f: (typeof frames)[number]) => (f.obs.added?.length ? 2 : 0) + (f.obs.action ? 1 : 0) - Math.abs(f.t - want) / 30;
    const best = inWindow.sort((a, b) => score(b) - score(a))[0]!;
    repairs.push(`photo step@${fmtTime(s.t)} ${s.photo_t == null ? "none" : fmtTime(s.photo_t)} → ${fmtTime(best.t)}`);
    s.photo_t = best.t;
  });
  return { report: out, repairs };
}
