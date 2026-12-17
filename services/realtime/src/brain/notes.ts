/**
 * What changed in one turn, as small notes for the live "thinking" strip, and
 * where each new value came from (the cook's words at that moment, or the
 * camera picture), kept on the value so anyone can tap it later.
 *
 * Both are worked out by comparing the recipe before and after the turn, so
 * they never depend on what the model says it did.
 */
import type { Bilingual, Evidence, RecipeLedger } from "@svaad/contracts";

export type NoteKind = "asked" | "answered" | "reminder" | "quiet" | "clock" | "clip" | "tidy" | "estimate" | "filled" | "check" | "memory";
export interface Note {
  kind: NoteKind;
  text: Bilingual;
}

export interface Waiting {
  question: string;
  about: string;
  ref: string | null;
  askedTurn: number;
  reminded: boolean;
}

const minutes = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return m ? `${m} min${s ? ` ${s} s` : ""}` : `${s} s`;
};
const minutesHi = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return m ? `${m} मिनट${s ? ` ${s} सेकंड` : ""}` : `${s} सेकंड`;
};

/** "milk", "step 2" … for a question's subject. */
function subject(l: RecipeLedger, w: Pick<Waiting, "about" | "ref">): Bilingual {
  const ing = w.ref ? l.ingredients.find((i) => i.id === w.ref) : undefined;
  const step = w.ref ? l.steps.find((s) => s.id === w.ref) : undefined;
  const what: Record<string, Bilingual> = {
    quantity: { en: "how much", hi: "कितना" },
    ingredients: { en: "how much", hi: "कितना" },
    heat: { en: "the heat", hi: "आँच" },
    duration: { en: "how long", hi: "कितनी देर" },
    cue: { en: "the sign it is ready", hi: "तैयार होने की पहचान" },
    servings: { en: "servings", hi: "कितने लोगों के लिए" },
    dish: { en: "the dish", hi: "पकवान" },
    name: { en: "the cook's name", hi: "नाम" },
    step: { en: "the next step", hi: "अगला चरण" },
  };
  const base = what[w.about] ?? { en: w.about, hi: w.about };
  if (ing) return { en: `${base.en}: ${ing.name.en || ing.name.hi}`, hi: `${ing.name.hi || ing.name.en} ${base.hi}` };
  if (step) return { en: `${base.en}, step ${step.order}`, hi: `चरण ${step.order}: ${base.hi}` };
  return base;
}

const key = (w: Pick<Waiting, "about" | "ref">) => `${w.about}:${w.ref ?? ""}`;

export function turnNotes(
  before: RecipeLedger,
  after: RecipeLedger,
  waitingBefore: Waiting[],
  waitingAfter: Waiting[],
  o: { reminded?: Pick<Waiting, "about" | "ref"> | null; cookTurns: number },
): Note[] {
  const notes: Note[] = [];

  // Questions Svaad is now holding on to, and late answers it matched.
  const was = new Set(waitingBefore.map(key));
  const now = new Set(waitingAfter.map(key));
  for (const w of waitingAfter) {
    if (was.has(key(w))) continue;
    const s = subject(after, w);
    notes.push({ kind: "asked", text: { en: `Remembering the question: ${s.en}`, hi: `सवाल याद रखा: ${s.hi}` } });
  }
  for (const w of waitingBefore) {
    // Answered in a later turn than it was asked: a reply the cook gave after finishing their own thought.
    if (now.has(key(w)) || o.cookTurns - w.askedTurn < 2) continue;
    const s = subject(after, w);
    notes.push({ kind: "answered", text: { en: `Matched a late answer: ${s.en}`, hi: `बाद में मिला जवाब जोड़ा: ${s.hi}` } });
  }
  if (o.reminded) {
    const s = subject(after, o.reminded);
    notes.push({ kind: "reminder", text: { en: `Reminding once: ${s.en}`, hi: `एक बार याद दिलाया: ${s.hi}` } });
  }

  // Amounts: a gap filled, or a rough amount kept honest as an estimate.
  for (const i of after.ingredients) {
    const old = before.ingredients.find((x) => x.id === i.id);
    if (!old) continue;
    const name = { en: i.name.en || i.name.hi, hi: i.name.hi || i.name.en };
    if (old.quantity.provenance === "missing" && i.quantity.provenance !== "missing") {
      const amount = i.quantity.text || [i.quantity.amount, i.quantity.unit].filter((x) => x != null).join(" ");
      notes.push({ kind: "filled", text: { en: `Filled a gap: ${name.en}, ${amount}`, hi: `खाली जगह भरी: ${name.hi}, ${amount}` } });
    }
  }
  for (const i of after.ingredients) {
    const old = before.ingredients.find((x) => x.id === i.id);
    if (i.quantity.provenance === "estimated" && i.quantity.text && old?.quantity.text !== i.quantity.text && (!old || old.quantity.provenance !== "estimated")) {
      notes.push({
        kind: "estimate",
        text: { en: `Kept as an estimate: “${i.quantity.text}” (${i.name.en || i.name.hi})`, hi: `अंदाज़ा माना: “${i.quantity.text}” (${i.name.hi || i.name.en})` },
      });
    }
  }

  // Svaad's clock.
  for (const s of after.steps) {
    const old = before.steps.find((x) => x.id === s.id);
    const action = { en: s.action.en || s.action.hi, hi: s.action.hi || s.action.en };
    if (s.startedAt && !old?.startedAt) notes.push({ kind: "clock", text: { en: `Clock started: ${action.en}`, hi: `घड़ी शुरू: ${action.hi}` } });
    if (s.cueAt && !old?.cueAt && s.timedSec)
      notes.push({ kind: "clock", text: { en: `Clock: ${action.en} took ${minutes(s.timedSec)}`, hi: `घड़ी: ${action.hi} में ${minutesHi(s.timedSec)} लगे` } });
  }
  return notes;
}

/**
 * Stamps where this turn's new values came from. Only values that changed get
 * the stamp, so an older value keeps the moment it was really said.
 */
export function stampEvidence(before: RecipeLedger, after: RecipeLedger, ev: Omit<Evidence, "frameUrl">): RecipeLedger {
  if (!ev.words && !ev.frameKey) return after;
  let l: RecipeLedger | null = null;
  const own = () => (l ??= structuredClone(after));
  for (const [n, i] of after.ingredients.entries()) {
    const old = before.ingredients.find((x) => x.id === i.id);
    const q = i.quantity;
    if (q.provenance === "missing") continue;
    if (old && old.quantity.text === q.text && old.quantity.amount === q.amount && old.quantity.unit === q.unit && old.quantity.provenance === q.provenance) continue;
    own().ingredients[n]!.quantity.evidence = { ...ev };
  }
  for (const [n, s] of after.steps.entries()) {
    const old = before.steps.find((x) => x.id === s.id);
    const same =
      old &&
      old.action.en === s.action.en &&
      old.action.hi === s.action.hi &&
      old.heat === s.heat &&
      old.durationText === s.durationText &&
      old.durationSec === s.durationSec &&
      old.sensoryCues.length === s.sensoryCues.length;
    if (same) continue;
    own().steps[n]!.evidence = { ...ev };
  }
  return l ?? after;
}
