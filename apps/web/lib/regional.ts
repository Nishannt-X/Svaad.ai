import type { Pair, Recipe } from "./recipes";

// Each card is a fictional family's entry in the sample archive.
type Entry = [string, Pair, Pair, Pair, Pair, Pair, Pair, Pair, Pair];
const entries: Entry[] = [
  [
    "poha",
    ["Lime poha", "नींबू पोहा"],
    ["Tara Desai", "तारा देसाई"],
    ["Maharashtra", "महाराष्ट्र"],
    ["Flattened rice", "पोहा"],
    ["Lime", "नींबू"],
    ["Rinse the poha briefly and let it drain.", "पोहा धोकर पानी निथार लें।"],
    [
      "Fold into tempered mustard seeds. Finish with lime.",
      "राई के तड़के में मिलाएँ। अंत में नींबू डालें।",
    ],
    [
      "My father always squeezed the lime at the table.",
      "बाबा हमेशा मेज़ पर नींबू निचोड़ते थे।",
    ],
  ],
  [
    "khichuri",
    ["Rainy-day khichuri", "बरसाती खिचुड़ी"],
    ["Ila Sen", "इला सेन"],
    ["West Bengal", "पश्चिम बंगाल"],
    ["Moong dal", "मूँग दाल"],
    ["Rice", "चावल"],
    ["Dry roast the dal until fragrant.", "दाल को खुशबू आने तक सूखा भूनें।"],
    [
      "Add rinsed rice and water. Simmer until soft.",
      "धुले चावल और पानी डालकर नरम होने तक पकाएँ।",
    ],
    [
      "At the first rain we put the big pot on.",
      "पहली बारिश में हम बड़ा बर्तन चढ़ाते हैं।",
    ],
  ],
  [
    "rasam",
    ["Pepper rasam", "काली मिर्च रसम"],
    ["Vani Iyer", "वाणी अय्यर"],
    ["Tamil Nadu", "तमिलनाडु"],
    ["Tomatoes", "टमाटर"],
    ["Black pepper", "काली मिर्च"],
    ["Crush pepper and cumin in a mortar.", "काली मिर्च और जीरा कूटें।"],
    [
      "Simmer with tomato and tamarind water until frothy.",
      "टमाटर और इमली के पानी में झाग आने तक पकाएँ।",
    ],
    [
      "My sister likes a little more pepper in her bowl.",
      "मेरी बहन अपनी कटोरी में थोड़ी और मिर्च चाहती है।",
    ],
  ],
  [
    "thoran",
    ["Beans thoran", "बीन्स थोरन"],
    ["Latha Nair", "लता नायर"],
    ["Kerala", "केरल"],
    ["Green beans", "हरी बीन्स"],
    ["Grated coconut", "कसा नारियल"],
    ["Slice the beans into little rings.", "बीन्स को छोटे गोल टुकड़ों में काटें।"],
    [
      "Steam with salt and fold in coconut.",
      "नमक के साथ भाप में पकाएँ और नारियल मिलाएँ।",
    ],
    [
      "We cut the beans together on the back step.",
      "हम आँगन की सीढ़ी पर साथ बैठकर बीन्स काटते हैं।",
    ],
  ],
  [
    "chokha",
    ["Smoky baingan chokha", "बैंगन चोखा"],
    ["Uma Sinha", "उमा सिन्हा"],
    ["Bihar", "बिहार"],
    ["Aubergine", "बैंगन"],
    ["Mustard oil", "सरसों का तेल"],
    [
      "Roast the aubergine until its skin chars.",
      "बैंगन को छिलका काला होने तक भूनें।",
    ],
    [
      "Peel, mash and fold in mustard oil and chopped onion.",
      "छीलकर मसलें और सरसों का तेल व कटा प्याज़ मिलाएँ।",
    ],
    [
      "The blackened skin tells me the inside is ready.",
      "काला छिलका देखकर पता चलता है कि अंदर पक गया।",
    ],
  ],
  [
    "kanji",
    ["Carrot kanji salad", "गाजर कांजी सलाद"],
    ["Rupa Mathur", "रूपा माथुर"],
    ["Rajasthan", "राजस्थान"],
    ["Carrot", "गाजर"],
    ["Ground mustard", "पिसी राई"],
    ["Cut the carrots into slender sticks.", "गाजर को पतली डंडियों में काटें।"],
    [
      "Toss with mustard, lime and salt and serve fresh.",
      "राई, नींबू और नमक मिलाकर ताज़ा परोसें।",
    ],
    [
      "This quick salad borrows the bite of our winter kanji.",
      "इस सलाद में हमारी सर्दियों की कांजी जैसा तीखापन है।",
    ],
  ],
  [
    "aloo",
    ["Jeera aloo", "जीरा आलू"],
    ["Noor Ali", "नूर अली"],
    ["Uttar Pradesh", "उत्तर प्रदेश"],
    ["Boiled potato", "उबला आलू"],
    ["Cumin", "जीरा"],
    ["Break the potatoes into uneven chunks.", "आलू को हाथ से टुकड़ों में तोड़ें।"],
    [
      "Toast cumin in oil. Fry potatoes until the edges colour.",
      "तेल में जीरा भूनें। आलू के किनारे सुनहरे होने दें।",
    ],
    [
      "Rough edges catch the cumin better.",
      "टेढ़े किनारों पर जीरा ज़्यादा चिपकता है।",
    ],
  ],
  [
    "doi",
    ["Cucumber doi", "खीरा दही"],
    ["Mina Das", "मीना दास"],
    ["Assam", "असम"],
    ["Yogurt", "दही"],
    ["Cucumber", "खीरा"],
    ["Beat the yogurt until smooth.", "दही को चिकना होने तक फेंटें।"],
    [
      "Fold in diced cucumber, salt and toasted cumin.",
      "कटा खीरा, नमक और भुना जीरा मिलाएँ।",
    ],
    [
      "I keep the cucumber crunchy for my grandson.",
      "मैं अपने पोते के लिए खीरा कुरकुरा रखती हूँ।",
    ],
  ],
  [
    "chutney",
    ["Peanut chutney", "मूँगफली चटनी"],
    ["Saroja Reddy", "सरोजा रेड्डी"],
    ["Andhra Pradesh", "आंध्र प्रदेश"],
    ["Peanuts", "मूँगफली"],
    ["Dried chilli", "सूखी मिर्च"],
    ["Roast peanuts and chillies on low heat.", "मूँगफली और मिर्च धीमी आँच पर भूनें।"],
    [
      "Grind with salt and a little water until creamy.",
      "नमक और थोड़ा पानी डालकर चिकना पीसें।",
    ],
    [
      "I leave a few nuts whole for the last bite.",
      "आख़िरी कौर के लिए कुछ दाने साबुत रखती हूँ।",
    ],
  ],
];
export const regional: Recipe[] = entries.map(
  ([id, title, cook, region, first, second, prep, finish, story], i) => ({
    id,
    title,
    cook,
    region,
    story,
    category:
      i === 8
        ? ["Chutney", "चटनी"]
        : i === 0
          ? ["Breakfast", "नाश्ता"]
          : ["Side dish", "साथ का व्यंजन"],
    diet: ["Vegetarian", "शाकाहारी"],
    art: "kitchen",
    price: i % 3 === 0 ? 0 : 29 + i * 5,
    photos: [],
    visibility: "public",
    ingredients: [
      { name: first, amount: ["", ""], source: "missing" },
      { name: second, amount: ["", ""], source: "missing" },
    ],
    steps: [prep, finish],
  }),
);
