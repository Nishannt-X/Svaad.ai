/**
 * Which drawn plate a recipe gets when it has no photo. The dish's own name
 * decides first (a glass of water for "boiling water", a katori of dal for
 * "dal tadka"), then its ingredients, then its category. A recipe Svaad cannot
 * place gets a plain thali, never another dish's picture.
 */
type Rule = [RegExp, string];

// Order matters: specific dishes before the generic words they contain.
const RULES: Rule[] = [
  [/\b(chai|tea)\b|चाय/i, "chai"],
  [/\b(coffee|kaapi)\b|कॉफ़ी|कॉफी/i, "coffee"],
  [/\b(lassi|chaas|chhach|buttermilk)\b|लस्सी|छाछ/i, "lassi"],
  [/\b(juice|sharbat|shikanji|nimbu pani|lemonade|panna)\b|शरबत|शिकंजी|जूस|पन्ना/i, "juice"],
  [/\b(milk|doodh|haldi doodh)\b|दूध/i, "milk"],
  [/\b(sol ?kadhi)\b|सोलकढ़ी/i, "solkadhi"],
  [/\b(rajma)\b|राजमा/i, "rajma"],
  [/\b(chole|chhole|chana masala)\b|छोले/i, "chole"],
  [/\b(sambar)\b|सांभर|सांबर/i, "sambar"],
  [/\b(rasam)\b|रसम/i, "rasam"],
  [/\b(dal|daal|dhal)\b|दाल/i, "dal"],
  [/\b(khichdi|khichuri)\b|खिचड़ी/i, "khichdi"],
  [/\b(biryani|pulao|pulav)\b|बिरयानी|पुलाव/i, "biryani"],
  [/\b(poha)\b|पोहा/i, "poha"],
  [/\b(maggi|noodles|chowmein)\b|मैगी|नूडल/i, "noodles"],
  [/\b(kheer|payasam)\b|खीर/i, "kheer"],
  [/\b(halwa|sheera)\b|हलवा/i, "halwa"],
  [/\b(laddoo|ladoo|laddu)\b|लड्डू/i, "laddoo"],
  [/\b(roti|chapati|phulka|paratha|puri|naan)\b|रोटी|चपाती|पराठा|पूरी/i, "paratha"],
  [/\b(raita)\b|रायता/i, "raita"],
  [/\b(chutney)\b|चटनी/i, "chutney"],
  [/\b(achar|achaar|pickle)\b|अचार/i, "achar"],
  [/\b(omelette|omelet|anda|egg|bhurji)\b|अंडा|आमलेट/i, "egg"],
  [/\b(fish|machli|machhi)\b|मछली/i, "fish"],
  [/\b(rice|chawal)\b|चावल/i, "rice"],
  [/\b(sabzi|sabji|bhaji|aloo|gobi|bhindi|baingan)\b|सब्ज़ी|सब्जी|आलू|गोभी|भिंडी|बैंगन/i, "sabzi"],
  [/\b(water)\b|पानी/i, "water"],
];

const BY_CATEGORY: Record<string, string> = {
  drink: "drink",
  sweet: "sweet",
  snack: "snack",
  breakfast: "breakfast",
  bread: "paratha",
  rice: "rice",
  dal: "dal",
  curry: "curry",
  sabzi: "sabzi",
  chutney: "chutney",
};

/** The look key for a recipe: dish name, then (for a one-ingredient dish) its ingredient, then category. */
export function plateKey(dish: { en?: string | null; hi?: string | null }, category?: string | null, ingredients: string[] = []): string {
  const name = `${dish.en ?? ""} ${dish.hi ?? ""}`;
  for (const [re, key] of RULES) if (re.test(name)) return key;
  const cat = BY_CATEGORY[(category ?? "").toLowerCase()];
  if (cat) return cat;
  // No name match and no category: a dish made of one main thing is pictured as that thing.
  const main = ingredients.join(" ");
  for (const [re, key] of RULES) if (ingredients.length && ingredients.length <= 2 && re.test(main)) return key;
  return "plain";
}

export function plateFor(dish: { en?: string | null; hi?: string | null }, category?: string | null, ingredients: string[] = []) {
  return "plate:" + plateKey(dish, category, ingredients);
}
