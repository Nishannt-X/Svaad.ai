/**
 * Reads the Indian Nutrient Databank (INDB) spreadsheet and judges each entry.
 *
 * INDB: Anuvaad Solutions, 1,014 cooked Indian recipes with nutrients per 100 g
 * and per serving. Vijayakumar A, Dubasi HB, Awasthi A, Jaacks LM. Development
 * of an Indian Food Composition Database. Current Developments in Nutrition,
 * 2024. Download: https://www.anuvaad.org.in/indian-nutrient-databank/
 *
 * Every INDB entry is a cooked dish, so it never replaces a raw-ingredient
 * value from IFCT. It is used (a) for the few ingredients that are themselves
 * prepared foods (cooked rice, chapati, chai, garam masala) and (b) as a
 * cross-check for whole recipes. Some entries are not believable (a poori at
 * 921 kcal, a kofta curry at 4,600 kcal a serving), so each one is filtered.
 */
import { $ } from "bun";

export interface IndbRow {
  code: string;
  name: string;
  /** Per 100 g: kcal, g, g, g, g (saturated), g, g (free sugar), mg. */
  per100g: { kcal: number; protein: number; carbs: number; fat: number; satFat: number; fibre: number; sugar: number; sodium: number };
  /** Notable minerals and vitamins per 100 g. */
  micro: { iron: number; calcium: number; vitC: number; vitA: number };
  unit: string | null;
  /** Grams in one serving, from the serving's energy over the per-100 g energy. */
  servingG: number | null;
  /** The same nutrients for one serving. */
  perServing: IndbRow["per100g"] | null;
  /** Why the entry is not trusted, or null. */
  suspect: string | null;
}

const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Column letters to index: A=0, B=1, AA=26. */
const colIndex = (ref: string) => [...ref.replace(/\d+/g, "")].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;

async function sheet(path: string): Promise<string[][]> {
  const read = async (member: string) => (await $`unzip -p ${path} ${member}`.quiet()).text();
  const shared = [...(await read("xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => decode([...m[1]!.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  const xml = await read("xl/worksheets/sheet1.xml");
  const rows: string[][] = [];
  for (const rm of xml.matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const cm of rm[1]!.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]!;
      const ref = /r="([A-Z]+)\d+"/.exec(attrs)?.[1];
      if (!ref) continue;
      const v = /<v>([\s\S]*?)<\/v>/.exec(cm[2] ?? "")?.[1];
      const inline = /<t[^>]*>([\s\S]*?)<\/t>/.exec(cm[2] ?? "")?.[1];
      row[colIndex(ref)] = /t="s"/.test(attrs) ? (shared[Number(v)] ?? "") : decode(inline ?? v ?? "");
    }
    rows.push(row);
  }
  return rows;
}

const FAT_OR_DRY = /nut|seed|chikki|laddu|ladoo|oil|ghee|butter|chivda|mixture|namkeen|chips|icing|pickle|achar|biscuit|cookie|papad|sev\b|bhujia|mathri|powder|masala/i;

export async function readIndb(path: string): Promise<IndbRow[]> {
  const rows = await sheet(path);
  const head = rows[0]!;
  const col = new Map(head.map((h, i) => [h, i] as const));
  const need = (h: string) => {
    const i = col.get(h);
    if (i === undefined) throw new Error(`INDB column ${h} not found`);
    return i;
  };
  const num = (r: string[], h: string) => Math.round((Number(r[need(h)]) || 0) * 1000) / 1000;
  const nutrients = (r: string[], p: string) => ({
    kcal: num(r, p + "energy_kcal"),
    protein: num(r, p + "protein_g"),
    carbs: num(r, p + "carb_g"),
    fat: num(r, p + "fat_g"),
    satFat: num(r, p + "sfa_mg") / 1000,
    fibre: num(r, p + "fibre_g"),
    sugar: num(r, p + "freesugar_g"),
    sodium: num(r, p + "sodium_mg"),
  });
  return rows.slice(1).filter((r) => r[need("food_code")]).map((r) => {
    const per100g = nutrients(r, "");
    const u = nutrients(r, "unit_serving_");
    const unit = (r[need("servings_unit")] ?? "").trim() || null;
    const servingG = unit && per100g.kcal > 0 && u.kcal > 0 ? Math.round((100 * u.kcal) / per100g.kcal) : null;
    const name = (r[need("food_name")] ?? "").trim();
    // Energy must agree with the macros (4/4/9), a serving must be a sane meal, and a dish
    // should not be denser than 600 kcal per 100 g unless it is a fat or a dry snack.
    const atwater = 4 * per100g.protein + 4 * per100g.carbs + 9 * per100g.fat;
    let suspect: string | null = null;
    if (atwater > 1 && Math.abs(per100g.kcal / atwater - 1) > 0.15) suspect = "energy does not match its protein, carbs and fat";
    else if (u.kcal > 1000) suspect = `one serving is ${Math.round(u.kcal)} kcal`;
    else if (per100g.kcal > 600 && !FAT_OR_DRY.test(name)) suspect = `${Math.round(per100g.kcal)} kcal per 100 g is not believable for this dish`;
    return {
      code: r[need("food_code")]!,
      name,
      per100g,
      micro: { iron: num(r, "iron_mg"), calcium: num(r, "calcium_mg"), vitC: num(r, "vitc_mg"), vitA: num(r, "vita_ug") },
      unit,
      servingG,
      perServing: unit && servingG ? u : null,
      suspect,
    };
  });
}
