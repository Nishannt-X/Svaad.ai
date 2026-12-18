/**
 * Measuring the cook's own katori, chammach, glass or cup on camera.
 *
 * The vision model only reads proportions from the picture: how many times
 * wider and deeper the vessel is than a reference object of known size lying
 * next to it. The millimetres and the volume are worked out here in code, as a
 * range. Without a reference object there is no measurement.
 *
 * Reference sizes:
 * - Indian coins, 2019 series (Government of India notification G.S.R. 184(E),
 *   6 March 2019; RBI "Issue of new series of coins"): ₹10 27 mm, ₹5 25 mm,
 *   ₹2 23 mm. The older ₹5 coin is 23 mm, so a ₹5 coin counts as 23–25 mm.
 * - A bank or ID card: ISO/IEC 7810 ID-1, 85.60 × 53.98 mm.
 */
import type { MeasureUnit, VesselEstimate } from "@svaad/contracts";
import { z } from "zod";
import { config } from "../config";
import { streamJson } from "../llm/bedrock";

export type Range = { lo: number; hi: number };
type Shape = VesselEstimate["shape"];

export const REFERENCES: Record<string, { mm: Range; en: string; hi: string }> = {
  coin_10: { mm: { lo: 27, hi: 27 }, en: "₹10 coin (27 mm)", hi: "₹10 का सिक्का" },
  coin_5: { mm: { lo: 23, hi: 25 }, en: "₹5 coin (23–25 mm)", hi: "₹5 का सिक्का" },
  coin_2: { mm: { lo: 23, hi: 23 }, en: "₹2 coin (23 mm)", hi: "₹2 का सिक्का" },
  card: { mm: { lo: 85.6, hi: 85.6 }, en: "bank or ID card (85.6 mm long)", hi: "बैंक या आईडी कार्ड" },
};

/** Millilitres a vessel of this shape holds, filled to the rim. Lengths in mm. */
export function volumeMl(shape: Shape, d: { rim: number; bottom: number | null; depth: number; width?: number | null }): number {
  const R = d.rim / 2;
  const h = d.depth;
  let mm3: number;
  switch (shape) {
    case "bowl":
      // A round katori: a spherical cap; with a flat base it is closer to a truncated cone.
      mm3 = d.bottom != null && d.bottom > 0 ? frustum(R, d.bottom / 2, h) : (Math.PI * h * (3 * R * R + h * h)) / 6;
      break;
    case "cylinder":
      mm3 = frustum(R, d.bottom != null && d.bottom > 0 ? d.bottom / 2 : R, h);
      break;
    case "cone":
      mm3 = frustum(R, d.bottom != null && d.bottom > 0 ? d.bottom / 2 : 0, h);
      break;
    case "spoon": {
      // The bowl of a spoon: half an ellipsoid, rim = length, width = across, depth = depth.
      const w = d.width ?? d.bottom ?? d.rim * 0.6;
      mm3 = (2 / 3) * Math.PI * (d.rim / 2) * (w / 2) * h;
      break;
    }
  }
  return mm3 / 1000;
}
const frustum = (R: number, r: number, h: number) => (Math.PI * h * (R * R + R * r + r * r)) / 3;

const SPREAD = { high: 0.2, medium: 0.3, low: 0.4 } as const;

/** What a vessel of each kind can sensibly hold; outside this the reading is wrong. */
const PLAUSIBLE: Record<MeasureUnit, Range> = {
  katori: { lo: 40, hi: 600 },
  glass: { lo: 80, hi: 700 },
  cup: { lo: 80, hi: 500 },
  chammach: { lo: 1.5, hi: 30 },
};

const ratio = z.number().positive().max(60);
const Reading = z.object({
  vessel_found: z.boolean(),
  vessel: z.string().nullish(),
  shape: z.enum(["bowl", "cylinder", "cone", "spoon"]).catch("bowl"),
  reference: z.string().nullish(),
  rim: ratio.nullish(),
  bottom: ratio.nullish(),
  depth: ratio.nullish(),
  width: ratio.nullish(),
  confidence: z.enum(["high", "medium", "low"]).catch("low"),
});

export type EstimateResult =
  | { ok: true; estimate: VesselEstimate }
  | { ok: false; reason: "no_reference" | "no_vessel" | "implausible" | "failed"; message: { en: string; hi: string } };

const UNIT_HI: Record<MeasureUnit, string> = { katori: "कटोरी", chammach: "चम्मच", glass: "गिलास", cup: "कप" };

export const MESSAGES = {
  no_reference: { en: "I could not see a coin or card next to it. Put a ₹10 coin beside it and try again.", hi: "पास में सिक्का या कार्ड नहीं दिखा। पास में ₹10 का सिक्का रखकर फिर कोशिश कीजिए।" },
  no_vessel: { en: "I could not see the vessel clearly. Show it from a little above, whole in the picture.", hi: "बर्तन साफ़ नहीं दिखा। थोड़ा ऊपर से, पूरा बर्तन फ़्रेम में दिखाइए।" },
  implausible: { en: "That size does not look right. Try again from a little higher, with the coin flat beside it.", hi: "नाप ठीक नहीं लगा। थोड़ा ऊपर से, सिक्का बगल में सीधा रखकर फिर कोशिश कीजिए।" },
  failed: { en: "Could not measure it just now. Please try again.", hi: "अभी नाप नहीं पाए। फिर कोशिश कीजिए।" },
} as const;

/** Turns the model's proportions into a measured range, or a reason it cannot. */
export function parseEstimate(json: unknown, unit: MeasureUnit): EstimateResult {
  const p = Reading.safeParse(json);
  if (!p.success) return { ok: false, reason: "failed", message: MESSAGES.failed };
  const r = p.data;
  const ref = r.reference ? REFERENCES[r.reference] : undefined;
  if (!ref) return { ok: false, reason: "no_reference", message: MESSAGES.no_reference };
  if (!r.vessel_found || r.rim == null || r.depth == null) return { ok: false, reason: "no_vessel", message: MESSAGES.no_vessel };
  const shape: Shape = unit === "chammach" ? "spoon" : unit === "katori" && r.shape === "spoon" ? "bowl" : r.shape;
  const at = (mm: number) => ({
    rim: r.rim! * mm,
    bottom: r.bottom != null ? r.bottom * mm : null,
    depth: r.depth! * mm,
    width: r.width != null ? r.width * mm : null,
  });
  const lo = at(ref.mm.lo);
  const hi = at(ref.mm.hi);
  const spread = SPREAD[r.confidence];
  const ml = { lo: volumeMl(shape, lo) * (1 - spread), hi: volumeMl(shape, hi) * (1 + spread) };
  const mid = (volumeMl(shape, lo) + volumeMl(shape, hi)) / 2;
  const ok = PLAUSIBLE[unit];
  if (!(mid >= ok.lo && mid <= ok.hi)) return { ok: false, reason: "implausible", message: MESSAGES.implausible };
  const round = (n: number) => (n >= 20 ? Math.round(n / 5) * 5 : Math.round(n * 2) / 2);
  return {
    ok: true,
    estimate: {
      unit,
      shape,
      reference: ref.en,
      rimMm: Math.round((lo.rim + hi.rim) / 2),
      bottomMm: lo.bottom != null && hi.bottom != null ? Math.round((lo.bottom + hi.bottom) / 2) : null,
      depthMm: Math.round((lo.depth + hi.depth) / 2),
      confidence: r.confidence,
      ml: { lo: Math.max(0.5, round(ml.lo)), hi: round(ml.hi) },
    },
  };
}

export const MEASURE_SYSTEM_PROMPT = `You measure a kitchen vessel in a photo by comparing it with a reference object of known size lying next to it.
Reference objects you may use (name them exactly): "coin_10" (Indian ₹10 coin), "coin_5" (₹5 coin), "coin_2" (₹2 coin), "card" (a bank, ID or credit card). Anything else, or none visible: "none".
Steps:
1. Find the vessel the user names and the reference object. If either is missing or too unclear to compare, say so (vessel_found false, or reference "none").
2. Estimate sizes as MULTIPLES of the reference's size (a coin's diameter; a card's long side), correcting for perspective as well as you can:
   - rim: the inner diameter across the top (for a spoon: the length of the spoon's bowl, not the handle);
   - bottom: the inner diameter of a flat base, or null if the bottom is rounded;
   - depth: the inside depth from rim to bottom;
   - width: for a spoon only, the width of its bowl; otherwise null.
3. shape: "bowl" (katori: round or flat-based bowl), "cylinder" (straight or slightly tapered glass or cup), "cone" (strongly tapered), "spoon".
4. confidence: "high" only when the reference and the vessel are both sharp, near each other, seen at a similar distance and from a helpful angle; otherwise "medium" or "low".
Do not compute volume. Answer ONLY with JSON:
{"vessel_found": true|false, "vessel": "<what you see>", "shape": "bowl|cylinder|cone|spoon", "reference": "coin_10|coin_5|coin_2|card|none", "rim": number|null, "bottom": number|null, "depth": number|null, "width": number|null, "confidence": "high|medium|low"}`;

export type VisionCall = (system: string, user: string, image: Uint8Array) => Promise<unknown>;

const defaultCall: VisionCall = async (system, user, image) =>
  (await streamJson({ modelId: config.visionModel, system, user, images: [image], maxTokens: 400, temperature: 0, timeoutMs: 20000 })).json;

/** Reads the frame with the vision model and measures the vessel. Never throws. */
export async function estimateVessel(image: Uint8Array, unit: MeasureUnit, call: VisionCall = defaultCall): Promise<EstimateResult> {
  const name = unit === "chammach" ? "spoon (chammach)" : unit;
  try {
    const json = await call(MEASURE_SYSTEM_PROMPT, `The vessel to measure: the cook's ${name}. Measure it against the reference object.`, image);
    return parseEstimate(json, unit);
  } catch {
    return { ok: false, reason: "failed", message: MESSAGES.failed };
  }
}

/** What Svaad says to ask for a measurement during a session (once). */
export function askToMeasure(unit: MeasureUnit, lang: "hi" | "en"): string {
  if (lang === "en") return `To remember your ${unit === "chammach" ? "spoon" : unit} size, please show it on camera with a ₹10 coin next to it.`;
  return `आपकी ${UNIT_HI[unit]} का नाप याद रखने के लिए, अपनी ${UNIT_HI[unit]} कैमरे पर दिखाइए, पास में एक ₹10 का सिक्का रख दीजिए।`;
}

/** What Svaad says after measuring. */
export function measuredLine(unit: MeasureUnit, ml: Range, lang: "hi" | "en"): string {
  const r = `${ml.lo}–${ml.hi} ml`;
  if (lang === "en") return `Thank you. Your ${unit === "chammach" ? "spoon" : unit} holds about ${r}. I will remember it.`;
  return `धन्यवाद। आपकी ${UNIT_HI[unit]} में लगभग ${r} आता है, याद रख लिया।`;
}
