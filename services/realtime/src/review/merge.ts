/**
 * Applies a review report to the live recipe as proposed fixes. The review
 * only adds or corrects what its evidence supports, and the cook's own edits
 * always win: once the recipe has changed since the session ended, only
 * additions to existing items are made (an amount that was missing, a sign, a
 * photo), never removals or corrections.
 */
import { honestProvenance, type Bilingual, type Photo, type RecipeLedger } from "@svaad/contracts";
import { tidyCues } from "../brain/ledger-ops";
import type { Report } from "../perception/investigator";
import { fmtTime } from "../perception/timeline";

const STOP = new Set("a an the of and or to in on with for into it its add put cook fry until till".split(" "));
const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .normalize("NFC")
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w && !STOP.has(w))
      .map((w) => w.replace(/(es|s)$/, "")),
  );
const overlap = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / Math.min(a.size, b.size);
};

/** Same ingredient: the same name in either language, or one English name contained in the other ("chilli powder", "red chilli powder"). */
export function sameIngredient(a: Bilingual, b: Bilingual) {
  const eq = (x: string, y: string) => !!x && !!y && x.trim().toLowerCase().normalize("NFC") === y.trim().toLowerCase().normalize("NFC");
  if (eq(a.hi, b.hi) || eq(a.en, b.en)) return true;
  return overlap(words(a.en), words(b.en)) === 1;
}

function nextId(prefix: string, items: { id: string }[]) {
  const max = Math.max(0, ...items.map((i) => Number(i.id.split("_")[1]) || 0));
  return `${prefix}_${max + 1}`;
}

const where = (e: { t: number; source: string } | undefined) => (e ? `${e.source} at ${fmtTime(e.t)}` : "from the session");
/** "थोड़ा सा / a little" → the cook's own words, the first half. */
const qtyWords = (q: string | null) => (q ?? "").split(" / ")[0]!.trim();

export interface MergeOptions {
  /** The cook changed the recipe after the session ended. */
  edited: boolean;
  /** Storage key of the saved frame nearest a moment, for step photos. */
  photoKeyAt: (t: number) => string | null;
  now?: string;
  sessionId?: string;
}

export function mergeReview(live: RecipeLedger, report: Report, o: MergeOptions): { ledger: RecipeLedger; fixes: string[] } {
  const l = structuredClone(live);
  const fixes: string[] = [];
  const now = o.now ?? new Date().toISOString();
  // Fixes carry the moment of the session they were found at, like live values do.
  const proof = (e: { t: number; source: string; detail: string } | undefined, frameKey: string | null = null) =>
    e || frameKey ? { sessionId: o.sessionId ?? null, t: e?.t ?? null, words: e?.source === "heard" ? e.detail : "", frameKey, via: "review" as const, at: now } : null;

  for (const ri of report.ingredients) {
    const name = { hi: ri.hi, en: ri.en };
    const text = qtyWords(ri.quantity);
    const ev = ri.evidence[0];
    const li = l.ingredients.find((x) => sameIngredient(x.name, name));
    if (!li) {
      // An ingredient the live conversation missed. Not after the cook edited the recipe: they may have removed it on purpose.
      if (o.edited || !ri.evidence.length) continue;
      const provenance = ri.provenance === "missing" ? "missing" : honestProvenance(ri.provenance, text, null);
      l.ingredients.push({
        id: nextId("ing", l.ingredients),
        name,
        quantity: { amount: null, unit: null, text: provenance === "missing" ? "" : text, provenance, note: null, evidence: proof(ev, ev && ev.source !== "heard" ? o.photoKeyAt(ev.t) : null) },
        prep: null,
        optional: false,
      });
      fixes.push(`Added ${ri.en || ri.hi} (${where(ev)})`);
      continue;
    }
    // An amount the live recipe did not have.
    if (li.quantity.provenance === "missing" && ri.provenance !== "missing" && text) {
      li.quantity = {
        ...li.quantity,
        text,
        provenance: honestProvenance(ri.provenance, text, li.quantity.amount),
        note: li.quantity.note,
        evidence: proof(ev, ev && ev.source !== "heard" ? o.photoKeyAt(ev.t) : null),
      };
      fixes.push(`${li.name.en || li.name.hi}: "${text}" (${where(ev)})`);
      continue;
    }
    // Honest stamps: a "said" with no number that the evidence shows was only a rough amount.
    if (!o.edited && li.quantity.provenance === "said" && li.quantity.amount == null && ri.provenance === "estimated") {
      li.quantity.provenance = "estimated";
      fixes.push(`${li.name.en || li.name.hi}: marked as estimated, not a stated amount`);
    }
  }

  // Steps are matched by what they say; an unmatched report step is left out rather than risk a duplicate.
  const taken = new Set<string>();
  for (const rs of report.steps) {
    const target = words(rs.en);
    let best: (typeof l.steps)[number] | null = null;
    let score = 0;
    for (const s of l.steps) {
      if (taken.has(s.id)) continue;
      const v = overlap(target, words(s.action.en));
      if (v > score) [best, score] = [s, v];
    }
    if (!best || score < 0.5) continue;
    taken.add(best.id);
    // Signs the camera showed (the cook's spoken ones are already in the live recipe).
    const before = best.sensoryCues.length;
    // A sign is a short phrase a cook would use ("oil separates at the edges"), not a scene description.
    const short = (c: { en: string; hi: string }) => (c.en || c.hi).trim().split(/\s+/).length <= 8;
    const added = rs.cues.filter((c) => c.source !== "heard" && (c.en || c.hi) && short(c));
    best.sensoryCues = tidyCues([...best.sensoryCues, ...added.map((c) => ({ hi: c.hi, en: c.en }))]);
    if (best.sensoryCues.length > before) {
      const c = added.find((x) => best!.sensoryCues.some((y) => y.en === x.en && y.hi === x.hi));
      if (c) fixes.push(`Step ${best.order}: sign "${c.en || c.hi}" (${c.source} at ${fmtTime(c.t)})`);
    }
    // A photo for a step that has none, from the moment the investigator picked.
    if (!best.photos.length && rs.photo_t != null) {
      const key = o.photoKeyAt(rs.photo_t);
      if (key) {
        const photo: Photo = { id: `ph_rev_${best.id}`, key, url: null, stepId: best.id, caption: null, source: "agent", takenAt: now };
        best.photos.push(photo);
        fixes.push(`Step ${best.order}: photo from ${fmtTime(rs.photo_t)}`);
      }
    }
  }

  if (fixes.length) {
    l.version += 1;
    l.updatedAt = now;
  }
  return { ledger: l, fixes };
}
