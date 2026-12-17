import { regional } from "./regional";
export type Lang = "en" | "hi";
export type Pair = [string, string];
export type Source = "said" | "seen" | "estimated" | "missing";
export interface Ingredient {
  name: Pair;
  amount: Pair;
  source: Source;
}
export interface Recipe {
  id: string;
  title: Pair;
  cook: Pair;
  region: Pair;
  category: Pair;
  diet: Pair;
  art: string;
  story: Pair;
  ingredients: Ingredient[];
  steps: Pair[];
  price: number;
  visibility: "public" | "private" | "unlisted";
  listingId?: string;
  ledger?: import("@svaad/contracts").RecipeLedger;
  cover?: string;
  photos: string[];
  owner?: string;
  draft?: boolean;
}
export const seeds: Recipe[] = [
  {
    id: "dal",
    title: ["Leela's dal tadka", "लीला की दाल तड़का"],
    cook: ["Leela Sharma", "लीला शर्मा"],
    region: ["Punjab", "पंजाब"],
    category: ["Main course", "मुख्य भोजन"],
    diet: ["Vegetarian", "शाकाहारी"],
    art: "dal",
    price: 0,
    story: [
      "Leela waits for the cumin to crackle before she pours the hot ghee over her dal. That sound is the part she wants her grandchildren to remember.",
      "लीला दाल पर घी डालने से पहले जीरा चटकने का इंतज़ार करती हैं। वह चाहती हैं कि उनके पोते-पोतियों को वही आवाज़ याद रहे।",
    ],
    ingredients: [
      {
        name: ["Arhar dal", "अरहर दाल"],
        amount: ["1 cup", "१ कप"],
        source: "said",
      },
      {
        name: ["Dried red chillies", "सूखी लाल मिर्च"],
        amount: ["2", "२"],
        source: "seen",
      },
      {
        name: ["Ghee", "घी"],
        amount: ["To taste", "स्वादानुसार"],
        source: "said",
      },
    ],
    steps: [
      [
        "Rinse the dal and simmer in water until the grains soften.",
        "दाल धोकर पानी में नरम होने तक पकाएँ।",
      ],
      [
        "Warm the ghee. Add cumin and red chillies and listen for the seeds to crackle.",
        "घी गरम करें। जीरा और लाल मिर्च डालें और जीरा चटकने दें।",
      ],
      [
        "Pour the sizzling tempering over the dal and cover briefly to hold the aroma.",
        "तड़का दाल पर डालें और खुशबू के लिए थोड़ी देर ढक दें।",
      ],
    ],
    visibility: "public",
    photos: [],
  },
  {
    id: "dosa",
    title: ["Padma's paper dosa", "पद्मा का पेपर डोसा"],
    cook: ["Padma Rao", "पद्मा राव"],
    region: ["Karnataka", "कर्नाटक"],
    category: ["Breakfast", "नाश्ता"],
    diet: ["Vegan", "वीगन"],
    art: "dosa",
    price: 49,
    story: [
      "Padma learned to spread batter on an iron tava in her mother's kitchen in Udupi. A dry edge tells her when the dosa is ready.",
      "पद्मा ने उडुपी में अपनी माँ से लोहे के तवे पर घोल फैलाना सीखा। किनारे सूखने पर डोसा तैयार होता है।",
    ],
    ingredients: [
      {
        name: ["Fermented dosa batter", "खमीर उठा डोसा घोल"],
        amount: ["1 ladle", "१ कलछी"],
        source: "said",
      },
      {
        name: ["Oil", "तेल"],
        amount: ["A few drops", "कुछ बूँदें"],
        source: "estimated",
      },
    ],
    steps: [
      [
        "Heat an iron tava until a drop of water sizzles.",
        "लोहे का तवा इतना गरम करें कि पानी की बूँद छनके।",
      ],
      [
        "Spread one ladle of batter outwards in a spiral.",
        "एक कलछी घोल गोल घुमाते हुए फैलाएँ।",
      ],
      [
        "Oil the edges. Lift when golden and crisp.",
        "किनारों पर तेल लगाएँ। सुनहरा और कुरकुरा होने पर उठाएँ।",
      ],
    ],
    visibility: "public",
    photos: [],
  },
  {
    id: "achar",
    title: ["Meera's aam ka achar", "मीरा का आम का अचार"],
    cook: ["Meera Shah", "मीरा शाह"],
    region: ["Gujarat", "गुजरात"],
    category: ["Pickle", "अचार"],
    diet: ["Vegan", "वीगन"],
    art: "achar",
    price: 79,
    story: [
      "In Meera's kitchen, the first raw mangoes of summer belong to the pickle jar. She teaches the quick version her family eats fresh.",
      "मीरा के घर गर्मियों के पहले कच्चे आम अचार के लिए होते हैं। यह ताज़ा खाने वाले झटपट अचार की विधि है।",
    ],
    ingredients: [
      { name: ["Raw mango", "कच्चा आम"], amount: ["1", "१"], source: "said" },
      {
        name: ["Crushed mustard", "कुटी राई"],
        amount: ["1 tsp", "१ छोटा चम्मच"],
        source: "said",
      },
    ],
    steps: [
      ["Wash, dry and dice the mango.", "आम धोकर सुखाएँ और काटें।"],
      [
        "Toss with mustard, chilli and salt to taste.",
        "राई, मिर्च और स्वादानुसार नमक मिलाएँ।",
      ],
      ["Serve fresh with dal and rice.", "दाल-चावल के साथ ताज़ा परोसें।"],
    ],
    visibility: "public",
    photos: [],
  },
  ...regional,
];
export const translated = (pair: Pair, lang: Lang) =>
  pair[lang === "hi" ? 1 : 0];
export const sourceLabels: Record<Source, Pair> = {
  said: ["Spoken", "बताया"],
  seen: ["Seen", "देखा"],
  estimated: ["Estimated", "अनुमानित"],
  missing: ["Missing", "पूछना है"],
};
