import { describe, expect, test } from "bun:test";
import { emptyLedger } from "@svaad/contracts";
import { applyOps } from "../src/brain/ledger-ops";
import { sessionFrames } from "../src/perception/frames";
import type { Report } from "../src/perception/investigator";
import { mergeReview } from "../src/review/merge";

const ing = (o: Record<string, unknown>) => ({ op: "ingredient", ref: null, hi: null, en: null, amount: null, unit: null, qty_text: null, provenance: null, qty_note: null, prep_hi: null, prep_en: null, optional: null, ...o }) as any;
const step = (o: Record<string, unknown>) => ({ op: "step", ref: null, order: null, hi: null, en: null, vessel: null, heat: null, duration_sec: null, duration_text: null, duration_provenance: null, cues: null, tip_hi: null, tip_en: null, timing: null, ...o }) as any;

const live = () =>
  applyOps(emptyLedger("r"), [
    ing({ hi: "प्याज", en: "Onion", qty_text: "दो", amount: 2, provenance: "said" }),
    ing({ hi: "नमक", en: "Salt" }),
    ing({ hi: "हल्दी", en: "Turmeric", qty_text: "ऐसे ही", provenance: "said" }),
    step({ hi: "प्याज भूनो", en: "Fry the onions in oil" }),
    step({ hi: "टमाटर डालो", en: "Add the tomatoes" }),
  ]).ledger;

const report = (o: Partial<Report> = {}): Report => ({
  dish: { hi: "सब्ज़ी", en: "Sabzi" },
  ingredients: [],
  steps: [],
  mismatches: [],
  doubts: [],
  ...o,
});
const heard = (t: number) => [{ t, source: "heard" as const, detail: "..." }];

describe("review merge", () => {
  test("adds a missed ingredient, fills a missing amount and marks a rough amount estimated", () => {
    const l = live();
    const r = report({
      ingredients: [
        { hi: "जीरा", en: "Cumin seeds", quantity: "एक चम्मच / one spoon", provenance: "said", evidence: heard(40) },
        { hi: "नमक", en: "Salt", quantity: "स्वाद अनुसार / to taste", provenance: "estimated", evidence: heard(90) },
        { hi: "हल्दी", en: "Turmeric", quantity: "थोड़ी / a little", provenance: "estimated", evidence: heard(95) },
        { hi: "प्याज", en: "Onions", quantity: "तीन / three", provenance: "seen", evidence: heard(10) },
      ],
    });
    const { ledger, fixes } = mergeReview(l, r, { edited: false, photoKeyAt: () => null });
    expect(ledger.ingredients.map((i) => i.name.en)).toEqual(["Onion", "Salt", "Turmeric", "Cumin seeds"]);
    expect(ledger.ingredients[1]!.quantity).toMatchObject({ text: "स्वाद अनुसार", provenance: "estimated" });
    expect(ledger.ingredients[2]!.quantity.provenance).toBe("estimated");
    // A stated amount is never replaced by the review.
    expect(ledger.ingredients[0]!.quantity).toMatchObject({ amount: 2, provenance: "said" });
    expect(fixes).toHaveLength(3);
    expect(ledger.version).toBe(l.version + 1);
  });

  test("after the cook edited the recipe, only fills gaps", () => {
    const r = report({
      ingredients: [
        { hi: "जीरा", en: "Cumin seeds", quantity: "एक चम्मच / one spoon", provenance: "said", evidence: heard(40) },
        { hi: "नमक", en: "Salt", quantity: "स्वाद अनुसार / to taste", provenance: "estimated", evidence: heard(90) },
        { hi: "हल्दी", en: "Turmeric", quantity: "थोड़ी / a little", provenance: "estimated", evidence: heard(95) },
      ],
    });
    const { ledger, fixes } = mergeReview(live(), r, { edited: true, photoKeyAt: () => null });
    expect(ledger.ingredients).toHaveLength(3);
    expect(ledger.ingredients[2]!.quantity.provenance).toBe("said");
    expect(fixes).toEqual(['Salt: "स्वाद अनुसार" (heard at 1:30)']);
  });

  test("adds camera signs and a photo to the matching step only", () => {
    const r = report({
      steps: [
        {
          t: 60,
          hi: "प्याज तेल में भूनें",
          en: "Fry onions in the oil",
          vessel: null,
          heat: null,
          duration: null,
          cues: [
            { hi: "सुनहरे भूरे", en: "golden brown", source: "seen", t: 300 },
            { hi: "छनछन", en: "sizzling", source: "heard", t: 70 },
            { hi: "…", en: "onions in a kadai with oil visible at the edges and steam rising from the pan surface", source: "seen", t: 280 },
          ],
          photo_t: 302,
          evidence: [],
        },
        { t: 400, hi: "ढक दो", en: "Cover and rest", vessel: null, heat: null, duration: null, cues: [], photo_t: 410, evidence: [] },
      ],
    });
    const { ledger, fixes } = mergeReview(live(), r, { edited: false, photoKeyAt: (t) => (t === 302 ? "frames/302.jpg" : null) });
    const fry = ledger.steps[0]!;
    expect(fry.sensoryCues.map((c) => c.en)).toEqual(["golden brown"]);
    expect(fry.photos.map((p) => p.key)).toEqual(["frames/302.jpg"]);
    expect(ledger.steps[1]!.photos).toHaveLength(0);
    expect(ledger.steps).toHaveLength(2);
    expect(fixes).toHaveLength(2);
  });

  test("nothing to fix leaves the recipe as it was", () => {
    const l = live();
    const { ledger, fixes } = mergeReview(l, report(), { edited: false, photoKeyAt: () => null });
    expect(fixes).toEqual([]);
    expect(ledger).toEqual(l);
  });
});

describe("saved session frames", () => {
  const frames = [10, 20, 30, 90].map((t) => ({ t, key: `f/${t}.jpg` }));
  const src = sessionFrames(frames, async (k) => new TextEncoder().encode(k));

  test("picks the nearest saved frame, or none when too far", async () => {
    expect((await src.at(24, "x"))?.ref).toBe("f/20.jpg");
    expect(await src.at(60, "x")).toBeNull();
  });

  test("lists frames in a range", async () => {
    expect((await src.between(15, 40, "x")).map((f) => f.t)).toEqual([20, 30]);
  });
});
