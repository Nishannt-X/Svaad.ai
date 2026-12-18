/**
 * Builds packages/contracts/src/health/dishes.json from the Indian Nutrient
 * Databank spreadsheet (see indb.ts for the source and how entries are judged).
 *
 *   bun scripts/build-indb.ts <Anuvaad_INDB_2024.11.xlsx>
 *
 * Kept: dishes that pass the plausibility checks and have a serving size.
 * Each keeps one serving's worth of nutrients, so a recipe can be compared
 * with "a bowl of this" without guessing weights.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { readIndb } from "./indb";

const file = process.argv[2];
if (!file) throw new Error("usage: bun scripts/build-indb.ts <INDB xlsx>");
const rows = await readIndb(file);

const r2 = (n: number) => Math.round(n * 100) / 100;
/** "Pea kofta curry (Matar kofta curry/ Mutter kofta)" → name + the other names it goes by. */
function names(raw: string): { n: string; a: string[] } {
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(raw.trim());
  if (!m) return { n: raw.trim(), a: [] };
  return { n: m[1]!.trim(), a: m[2]!.split(/[\/,;]/).map((x) => x.trim()).filter(Boolean) };
}

const kept = rows.filter((r) => !r.suspect && r.servingG && r.perServing && r.unit);
const dishes = kept.map((r) => {
  const { n, a } = names(r.name);
  const s = r.perServing!;
  const k = r.servingG! / 100;
  return {
    c: r.code,
    n,
    ...(a.length ? { a } : {}),
    u: r.unit!,
    g: r.servingG!,
    s: {
      kcal: Math.round(s.kcal),
      protein: r2(s.protein),
      carbs: r2(s.carbs),
      fat: r2(s.fat),
      satFat: r2(s.satFat),
      fibre: r2(s.fibre),
      sugar: r2(s.sugar),
      sodium: Math.round(s.sodium),
      iron: r2(r.micro.iron * k),
      calcium: Math.round(r.micro.calcium * k),
      vitC: r2(r.micro.vitC * k),
    },
  };
});

const out = join(import.meta.dir, "../../../packages/contracts/src/health/dishes.json");
writeFileSync(
  out,
  JSON.stringify(
    {
      source: "Indian Nutrient Databank (INDB), Anuvaad Solutions, 2024.11",
      cite: "Vijayakumar A, Dubasi HB, Awasthi A, Jaacks LM. Development of an Indian Food Composition Database. Current Developments in Nutrition. 2024;103790.",
      url: "https://www.anuvaad.org.in/indian-nutrient-databank/",
      kept: dishes.length,
      of: rows.length,
      dishes,
    },
    null,
    0,
  ) + "\n",
);
const why = new Map<string, number>();
for (const r of rows) if (r.suspect) why.set(r.suspect.replace(/\d+/g, "N"), (why.get(r.suspect.replace(/\d+/g, "N")) ?? 0) + 1);
console.log(`${dishes.length} of ${rows.length} dishes kept → ${out}`);
console.log("left out:", rows.filter((r) => r.suspect).length, "suspect,", rows.filter((r) => !r.suspect && !(r.servingG && r.unit)).length, "with no serving size");
for (const [k, v] of why) console.log(`  ${v} × ${k}`);
