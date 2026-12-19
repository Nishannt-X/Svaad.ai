/**
 * The sample archive. Every cook, story and recipe here is fictional and
 * written for the demo. The marketplace adds more regional entries in
 * ./regional.ts.
 */
import { bi, type Book, type CookPage } from "../model";
import { sample } from "./build";
import { regionalBooks, regionalCooks } from "./regional";

export const cooks: CookPage[] = [
  {
    id: "leela",
    name: bi("Leela Sharma", "लीला शर्मा"),
    place: bi("Ludhiana, Punjab", "लुधियाना, पंजाब"),
    since: bi("Cooking since 1971", "1971 से रसोई में"),
    story: bi(
      "Leela learned dal from her mother-in-law in a kitchen with one kerosene stove. Her grandchildren live in three countries now. She records so they can cook it the way she does, by the sound of the cumin.",
      "लीला ने एक केरोसिन स्टोव वाली रसोई में अपनी सास से दाल बनाना सीखा। आज उनके पोते-पोतियाँ तीन देशों में रहते हैं। वे रिकॉर्ड करती हैं ताकि बच्चे जीरे की आवाज़ सुनकर वैसे ही दाल बनाएँ जैसे वे बनाती हैं।",
    ),
    quote: bi(
      "When they hear the cumin, they will remember my kitchen.",
      "जब जीरे की आवाज़ सुनेंगे, तो मेरी रसोई याद आएगी।",
    ),
    art: "leela",
    joinedAt: "2026-09-02T09:00:00.000Z",
    sample: true,
  },
  {
    id: "padma",
    name: bi("Padma Rao", "पद्मा राव"),
    place: bi("Udupi, Karnataka", "उडुपी, कर्नाटक"),
    since: bi("Cooking since 1979", "1979 से रसोई में"),
    story: bi(
      "Padma ran a breakfast counter from her verandah for twenty years. She never measured the batter. Svaad asked her to show the tava on camera, and that photo is now the first page of her book.",
      "पद्मा ने बीस साल अपने बरामदे से नाश्ते की दुकान चलाई। उन्होंने घोल कभी नापा नहीं। Svaad ने कैमरे पर तवा दिखाने को कहा, और वही फ़ोटो अब उनकी किताब का पहला पन्ना है।",
    ),
    quote: bi(
      "The edge of the dosa tells you. You only have to look.",
      "डोसे का किनारा बता देता है। बस देखना आना चाहिए।",
    ),
    joinedAt: "2026-10-11T09:00:00.000Z",
    sample: true,
  },
  {
    id: "meera",
    name: bi("Meera Shah", "मीरा शाह"),
    place: bi("Bhavnagar, Gujarat", "भावनगर, गुजरात"),
    since: bi("Cooking since 1984", "1984 से रसोई में"),
    story: bi(
      "Every summer Meera's terrace turns yellow with mangoes drying in the sun. Her pickle has been sent in steel tins to every wedding in the family.",
      "हर गर्मी में मीरा की छत धूप में सूखते आमों से पीली हो जाती है। उनका अचार परिवार की हर शादी में स्टील के डिब्बों में गया है।",
    ),
    quote: bi(
      "Sun, salt and patience. The mango does the rest.",
      "धूप, नमक और सब्र। बाकी आम खुद कर लेता है।",
    ),
    joinedAt: "2026-08-20T09:00:00.000Z",
    sample: true,
  },
  ...regionalCooks,
];

export const samples: Book[] = [
  sample({
    id: "leela-dal-tadka",
    title: ["Leela's dal tadka", "लीला की दाल तड़का"],
    cookId: "leela",
    cookName: ["Leela Sharma", "लीला शर्मा"],
    region: ["Punjab", "पंजाब"],
    category: "dal",
    diet: "veg",
    art: "dal",
    price: 0,
    cooked: 412,
    sales: 0,
    story: [
      "Leela waits for the cumin to crackle before she pours the ghee over her dal. That sound is the part she wants her grandchildren to remember.",
      "लीला दाल पर घी डालने से पहले जीरा चटकने का इंतज़ार करती हैं। वही आवाज़ वे अपने पोते-पोतियों को याद दिलाना चाहती हैं।",
    ],
    description: [
      "Everyday arhar dal with a ghee, cumin and red chilli tadka.",
      "रोज़ की अरहर दाल, घी-जीरा-लाल मिर्च के तड़के के साथ।",
    ],
    servings: { count: 4, text: "char log", prov: "said" },
    totalMin: 45,
    addressAs: "Leela ji",
    ingredients: [
      ["Arhar dal", "अरहर दाल", "ek katori", "said", 1, "katori", ["washed twice", "दो बार धुली"]],
      ["Water", "पानी", "teen katori", "said", 3, "katori"],
      ["Turmeric", "हल्दी", "aadha chammach", "said", 0.5, "tsp"],
      ["Salt", "नमक", "andaaz se", "estimated"],
      ["Ghee", "घी", "do bade chammach", "seen", 2, "tbsp"],
      ["Cumin", "जीरा", "ek chammach", "said", 1, "tsp"],
      ["Dried red chillies", "सूखी लाल मिर्च", "do", "seen", 2, "piece"],
      ["Asafoetida", "हींग", "chutki bhar", "estimated", 1, "pinch"],
    ],
    utensils: [
      ["Pressure cooker", "कुकर"],
      ["Small iron tadka pan", "छोटी लोहे की तड़का कड़ाही"],
    ],
    steps: [
      {
        en: "Rinse the dal twice and cook it with water, turmeric and salt.",
        hi: "दाल दो बार धोकर पानी, हल्दी और नमक के साथ कुकर में चढ़ाएँ।",
        sec: 900,
        dur: "teen seeti",
        durProv: "said",
        heat: "medium",
        timed: 1015,
        uses: [0, 1, 2, 3],
        cues: [["Three whistles on medium flame", "मध्यम आँच पर तीन सीटी"]],
      },
      {
        en: "Mash the dal lightly with the back of a ladle.",
        hi: "कलछी के पीछे से दाल को हल्का सा घोंट लें।",
        cues: [["Smooth, but a few grains still whole", "चिकनी, पर कुछ दाने साबुत"]],
      },
      {
        en: "Heat the ghee. Add cumin, red chillies and asafoetida.",
        hi: "घी गरम करें। जीरा, लाल मिर्च और हींग डालें।",
        sec: 60,
        dur: "jab tak jeera chatke",
        durProv: "estimated",
        heat: "medium",
        timed: 48,
        uses: [4, 5, 6, 7],
        cues: [
          ["The cumin crackles and turns a shade darker", "जीरा चटके और थोड़ा गहरा हो जाए"],
          ["The chillies puff and darken, not black", "मिर्च फूले और गहरी हो, काली नहीं"],
        ],
        tips: [["Take it off the flame before the chillies blacken", "मिर्च काली होने से पहले आँच से हटा लें"]],
      },
      {
        en: "Pour the tadka over the dal and cover at once.",
        hi: "तड़का दाल पर डालें और तुरंत ढक दें।",
        sec: 120,
        dur: "do minute",
        durProv: "said",
        cues: [["You hear one loud sizzle", "एक ज़ोर की छन्न की आवाज़ आए"]],
        tips: [["Covering keeps the smell of the ghee in the dal", "ढकने से घी की खुशबू दाल में रहती है"]],
      },
    ],
    tips: [["Eat it with plain rice and a little more ghee on top", "सादे चावल के साथ, ऊपर थोड़ा और घी डालकर खाएँ"]],
    collections: ["everyday", "first-recipes"],
    publishedAt: "2026-11-02T09:00:00.000Z",
  }),
  // A deliberately short recipe: it shows the one-page recipe card.
  sample({
    id: "leela-nimbu-pani",
    title: ["Leela's nimbu pani", "लीला का नींबू पानी"],
    cookId: "leela",
    cookName: ["Leela Sharma", "लीला शर्मा"],
    region: ["Punjab", "पंजाब"],
    category: "drink",
    diet: "vegan",
    art: "nimbu-pani",
    price: 0,
    cooked: 96,
    sales: 0,
    story: ["For whoever rings the bell on a June afternoon.", "जून की दोपहर में जो भी घंटी बजाए, उसके लिए।"],
    description: ["Lemon, sugar and a pinch of salt in cold water.", "ठंडे पानी में नींबू, चीनी और चुटकी भर नमक।"],
    servings: { count: 2, text: "do glass", prov: "said" },
    totalMin: 5,
    addressAs: "Leela ji",
    ingredients: [
      ["Cold water", "ठंडा पानी", "do glass", "said", 2, "glass"],
      ["Lemon", "नींबू", "ek", "said", 1, "piece"],
      ["Sugar", "चीनी", "do chammach", "said", 2, "tsp"],
      ["Salt", "नमक", "thoda sa", "estimated"],
    ],
    utensils: [
      ["Tall glass", "लंबा गिलास"],
      ["Stirring spoon", "चम्मच"],
    ],
    steps: [
      {
        en: "Squeeze the lemon into the water and stir in the sugar.",
        hi: "नींबू पानी में निचोड़ें और चीनी घोल दें।",
        uses: [0, 1, 2],
        cues: [["No sugar left at the bottom", "नीचे चीनी न बचे"]],
      },
      {
        en: "Add the salt, taste, and serve at once.",
        hi: "नमक डालें, चखें और तुरंत दें।",
        uses: [3],
        tips: [["Roll the lemon on the counter first; it gives more juice", "पहले नींबू को स्लैब पर बेलें, रस ज़्यादा निकलता है"]],
      },
    ],
    collections: ["summer"],
    publishedAt: "2026-11-05T09:00:00.000Z",
  }),
  sample({
    id: "padma-paper-dosa",
    title: ["Padma's paper dosa", "पद्मा का पेपर डोसा"],
    cookId: "padma",
    cookName: ["Padma Rao", "पद्मा राव"],
    region: ["Karnataka", "कर्नाटक"],
    category: "breakfast",
    diet: "vegan",
    art: "dosa",
    price: 49,
    cooked: 188,
    sales: 64,
    story: [
      "Padma learned to spread batter on an iron tava in her mother's kitchen in Udupi. A dry edge tells her when the dosa is ready.",
      "पद्मा ने उडुपी में अपनी माँ से लोहे के तवे पर घोल फैलाना सीखा। किनारा सूखे तो डोसा तैयार।",
    ],
    description: [
      "Thin, crisp dosa from fermented rice and urad batter on an iron tava.",
      "खमीर उठे चावल-उड़द के घोल से लोहे के तवे पर पतला, कुरकुरा डोसा।",
    ],
    servings: { count: null, text: "jitne log, utne dose", prov: "estimated" },
    totalMin: 30,
    language: "en",
    addressAs: "Padma amma",
    ingredients: [
      ["Fermented dosa batter", "खमीर उठा डोसा घोल", "one ladle per dosa", "said", 1, "ladle"],
      ["Gingelly oil", "तिल का तेल", "a few drops", "estimated"],
      ["Onion, halved", "आधा प्याज़", "half", "said", 0.5, "piece"],
      ["Water", "पानी", "a sprinkle", "estimated"],
    ],
    utensils: [
      ["Iron tava", "लोहे का तवा"],
      ["Flat-bottomed ladle", "चपटी कलछी"],
    ],
    steps: [
      {
        en: "Heat the iron tava and wipe it with the cut onion dipped in oil.",
        hi: "लोहे का तवा गरम करें और तेल में डुबोए आधे प्याज़ से पोंछें।",
        heat: "high",
        uses: [1, 2],
        cues: [["A sprinkle of water dances and vanishes", "पानी के छींटे नाचकर उड़ जाएँ"]],
      },
      {
        en: "Lower the flame. Pour one ladle of batter in the centre and spread outwards in a spiral.",
        hi: "आँच धीमी करें। बीच में एक कलछी घोल डालकर गोल-गोल बाहर की ओर फैलाएँ।",
        heat: "medium",
        uses: [0],
        tips: [["Press lightly; the ladle should glide, not push", "हल्का दबाएँ, कलछी फिसले, धकेले नहीं"]],
      },
      {
        en: "Drizzle oil on the edges and in the middle.",
        hi: "किनारों पर और बीच में तेल की बूँदें डालें।",
        uses: [1],
      },
      {
        en: "Roll it off when the base is golden and the edges lift by themselves.",
        hi: "नीचे से सुनहरा हो और किनारे खुद उठने लगें तब मोड़कर उतारें।",
        sec: 120,
        dur: "about two minutes",
        durProv: "estimated",
        cues: [
          ["The edges turn dry and curl up", "किनारे सूखकर ऊपर मुड़ने लगें"],
          ["Golden underneath, no white patches", "नीचे सुनहरा, कहीं सफ़ेद नहीं"],
        ],
      },
    ],
    tips: [["Sprinkle water on the tava between dosas to cool it", "हर डोसे के बीच तवे पर पानी छिड़ककर ठंडा करें"]],
    collections: ["breakfast", "south"],
    publishedAt: "2026-11-14T09:00:00.000Z",
  }),
  sample({
    id: "meera-aam-achar",
    title: ["Meera's chundo-style mango achar", "मीरा का आम का अचार"],
    cookId: "meera",
    cookName: ["Meera Shah", "मीरा शाह"],
    region: ["Gujarat", "गुजरात"],
    category: "pickle",
    diet: "jain",
    art: "achar",
    price: 79,
    cooked: 97,
    sales: 41,
    story: [
      "In Meera's kitchen the first raw mangoes of summer belong to the pickle jar. This is the quick version her family eats fresh with thepla.",
      "मीरा के घर गर्मियों के पहले कच्चे आम अचार के लिए होते हैं। यह वह झटपट अचार है जो परिवार थेपले के साथ ताज़ा खाता है।",
    ],
    description: [
      "Raw mango, mustard and chilli, ready in a day.",
      "कच्चा आम, राई और मिर्च, एक दिन में तैयार।",
    ],
    servings: { count: null, text: "ek barni", prov: "said" },
    totalMin: 40,
    language: "hi",
    addressAs: "Meera ben",
    ingredients: [
      ["Raw mango", "कच्चा आम", "do bade", "said", 2, "piece", ["diced with skin", "छिलके समेत कटा"]],
      ["Crushed mustard", "कुटी राई", "do chammach", "said", 2, "tbsp"],
      ["Red chilli powder", "लाल मिर्च पाउडर", "dedh chammach", "said", 1.5, "tbsp"],
      ["Turmeric", "हल्दी", "ek chammach", "said", 1, "tsp"],
      ["Salt", "नमक", "andaaz se", "estimated"],
      ["Mustard oil", "सरसों का तेल", "aadhi katori", "seen", 0.5, "katori"],
    ],
    utensils: [
      ["Dry glass jar", "सूखा काँच का जार"],
      ["Mixing bowl", "मिलाने का कटोरा"],
      ["Small pan", "छोटा पैन"],
    ],
    steps: [
      {
        en: "Wash the mangoes and dry them completely in the sun.",
        hi: "आम धोकर धूप में पूरी तरह सुखा लें।",
        dur: "jab tak ek boond paani na rahe",
        durProv: "estimated",
        uses: [0],
        tips: [["Even one drop of water spoils the jar", "एक बूँद पानी भी बरनी खराब कर देता है"]],
      },
      {
        en: "Dice with the skin on and toss with salt and turmeric.",
        hi: "छिलके समेत काटें और नमक-हल्दी में लपेटें।",
        uses: [0, 3, 4],
      },
      {
        en: "Heat the oil until it smokes, then let it cool fully.",
        hi: "तेल को धुआँ आने तक गरम करें, फिर पूरा ठंडा होने दें।",
        heat: "high",
        uses: [5],
        cues: [["A thin smoke rises and the sharp smell softens", "हल्का धुआँ उठे और तीखी गंध कम हो जाए"]],
      },
      {
        en: "Mix in the mustard and chilli, pour the cooled oil over and fill a dry jar.",
        hi: "राई और मिर्च मिलाएँ, ठंडा तेल डालें और सूखी बरनी में भर दें।",
        uses: [1, 2, 5],
        cues: [["Every piece is coated red", "हर टुकड़ा लाल मसाले में लिपटा हो"]],
      },
    ],
    tips: [["Shake the jar each morning for three days", "तीन दिन तक रोज़ सुबह बरनी हिलाएँ"]],
    collections: ["summer", "west"],
    publishedAt: "2026-10-28T09:00:00.000Z",
  }),
  ...regionalBooks,
];

export const allSamples = samples;
export const sampleById = (id: string) => samples.find((b) => b.id === id);
export const cookById = (id: string) => cooks.find((c) => c.id === id);

/** Featured shelves on the marketplace. Keys match Book.collections. */
export const collections: { id: string; title: { en: string; hi: string }; note: { en: string; hi: string } }[] = [
  {
    id: "everyday",
    title: bi("Everyday dal-chawal", "रोज़ का दाल-चावल"),
    note: bi("The food nobody wrote down because it was always there", "वह खाना जो कभी लिखा नहीं गया, क्योंकि हमेशा बनता था"),
  },
  {
    id: "first-recipes",
    title: bi("First recipes for new kitchens", "नई रसोई की पहली विधियाँ"),
    note: bi("For the grandchild who just moved out", "उस पोते-पोती के लिए जो अभी घर से निकले हैं"),
  },
  {
    id: "summer",
    title: bi("For hot afternoons", "गर्म दोपहरों के लिए"),
    note: bi("Pickles, sour curries and cooling drinks", "अचार, खट्टी सब्ज़ियाँ और ठंडे पेय"),
  },
  {
    id: "rainy-day",
    title: bi("When it rains", "जब बारिश हो"),
    note: bi("Pots that come down from the loft at the first rain", "पहली बारिश में टांड से उतरने वाले बर्तन"),
  },
  {
    id: "winter",
    title: bi("Winter kitchens", "सर्दियों की रसोई"),
    note: bi("Greens, ghee and long Sunday cooking", "साग, घी और इतवार की लंबी पकाई"),
  },
  {
    id: "south",
    title: bi("From southern kitchens", "दक्षिण की रसोई से"),
    note: bi("Tava, tamarind and fresh coconut", "तवा, इमली और ताज़ा नारियल"),
  },
  {
    id: "festival",
    title: bi("For festival days", "त्योहार के दिनों के लिए"),
    note: bi("Dishes made for forty, written down for four", "चालीस लोगों के लिए बनते पकवान, चार के लिए लिखे"),
  },
  {
    id: "quick",
    title: bi("Under twenty minutes", "बीस मिनट से कम"),
    note: bi("For mornings when the bus is already at the corner", "उन सुबहों के लिए जब बस मोड़ पर आ चुकी हो"),
  },
];
