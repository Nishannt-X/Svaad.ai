import { describe, expect, test } from "bun:test";
import { buildPages } from "@/components/book/pages";
import { honestProvenance } from "@/lib/model";
import { samples } from "@/lib/seeds";
import type { Book } from "@/lib/model";

const big = samples.find((b) => b.ledger.steps.length > 3 && b.ledger.ingredients.length > 6)!;

/** A copy of a sample cut down to a short recipe with no photos and no story, like boiling water. */
function shrink(book: Book, steps: number, ingredients: number): Book {
  const ledger = structuredClone(book.ledger);
  ledger.steps = ledger.steps.slice(0, steps).map((s) => ({ ...s, photos: [] }));
  ledger.ingredients = ledger.ingredients.slice(0, ingredients);
  ledger.tips = [];
  ledger.story = null;
  ledger.dish.description = null;
  return { ...book, ledger, unlocked: true };
}

describe("book length follows the recipe", () => {
  test("a simple recipe is a cover, one card and a back", () => {
    const kinds = buildPages(shrink(big, 2, 2)).map((p) => p.kind);
    expect(kinds).toEqual(["cover", "card", "back"]);
  });

  test("a long recipe pairs photo-less steps and keeps every step", () => {
    const book = { ...big, unlocked: true };
    const pages = buildPages(book);
    const steps = pages.flatMap((p) => (p.kind === "steps" ? p.steps : []));
    expect(steps.map((s) => s.id).sort()).toEqual(book.ledger.steps.map((s) => s.id).sort());
    for (const p of pages)
      if (p.kind === "steps" && p.steps.length > 1) expect(p.steps.some((s) => s.photos.some((x) => x.url))).toBe(false);
    expect(pages.filter((p) => p.kind === "steps").length).toBeLessThan(book.ledger.steps.length + 1);
  });

  test("a locked book stays a short preview", () => {
    const kinds = buildPages({ ...big, unlocked: false }).map((p) => p.kind);
    expect(kinds[0]).toBe("cover");
    expect(kinds.at(-1)).toBe("locked");
    expect(kinds.length).toBeLessThanOrEqual(3);
  });
});

describe("stamps are honest", () => {
  test("a vague phrase with no number is not 'said'", () => {
    expect(honestProvenance("said", "थोड़ा सा", null)).toBe("estimated");
    expect(honestProvenance("said", "थोड़ी देर", null)).toBe("estimated");
    expect(honestProvenance("said", "to taste", null)).toBe("estimated");
  });
  test("a stated amount keeps its stamp", () => {
    expect(honestProvenance("said", "2 कप", 2)).toBe("said");
    expect(honestProvenance("said", "आधा चम्मच", null)).toBe("said");
    expect(honestProvenance("seen", "थोड़ा सा", null)).toBe("seen");
  });
});
