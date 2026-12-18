/**
 * Builds packages/contracts/src/health/foods.json: nutrients per 100 g and household portion
 * weights for the ingredients of an Indian home kitchen.
 *
 * Nutrients come from the Indian Food Composition Tables 2017 (Longvah T. et
 * al., National Institute of Nutrition, ICMR, Hyderabad), read from the open
 * ifct2017 dataset (npm @ifct2017/compositions, MIT, by Subhajit Sahu).
 * Foods IFCT does not list (salt, sugar, butter, curd, ...) and all household
 * portion weights (tsp, tbsp, cup, piece) come from USDA FoodData Central,
 * SR Legacy (public domain, CC0):
 *   https://fdc.nal.usda.gov/download-datasets  (FoodData_Central_sr_legacy_food_csv_2018-04.zip)
 *
 *   bun scripts/build-nutrition.ts <unzipped SR Legacy CSV folder> <IFCT index.csv>
 *
 * Every number in the output comes from these datasets or from a weight
 * written below. Each kitchen ingredient names the exact food it uses;
 * "approx" marks the few with no direct match (the closest food is used and
 * the app says so).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readIndb } from "./indb";

interface Kitchen {
  key: string;
  /** English and Hindi names and common spellings the cook might use. */
  names: string[];
  /** Exact IFCT 2017 food name; nutrients come from here when given. */
  ifct?: string;
  /** INDB food code, only for a spice blend IFCT and USDA do not list (see indb.ts). Never a cooked dish. */
  indb?: string;
  /** Exact SR Legacy description: nutrients when there is no IFCT or INDB food, and household portion weights. */
  sr?: string;
  approx?: string;
  /** Grams in one piece, when the SR portions have no fitting "medium"/"whole" entry. */
  pieceG?: number;
  /** Grams per millilitre, for spoon and cup amounts when SR lists no household portion. */
  gPerMl?: number;
}

// prettier-ignore
const KITCHEN: Kitchen[] = [
  // Fats and oils
  { key: "ghee", names: ["ghee", "घी", "desi ghee", "clarified butter"], ifct: "Ghee", sr: "Butter, Clarified butter (ghee)", gPerMl: 0.91 },
  { key: "butter", names: ["butter", "मक्खन", "makkhan", "white butter"], sr: "Butter, salted" },
  { key: "mustard_oil", names: ["mustard oil", "सरसों का तेल", "sarson tel", "kachi ghani"], ifct: "Mustard oil", sr: "Oil, mustard" },
  { key: "oil", names: ["oil", "तेल", "refined oil", "vegetable oil", "cooking oil", "sunflower oil", "soybean oil"], ifct: "Sunflower oil", sr: "Oil, soybean, salad or cooking" },
  { key: "groundnut_oil", names: ["groundnut oil", "peanut oil", "मूंगफली का तेल"], ifct: "Groundnut oil", sr: "Oil, peanut, salad or cooking" },
  { key: "coconut_oil", names: ["coconut oil", "नारियल तेल"], ifct: "Coconut oil", sr: "Oil, coconut" },
  { key: "olive_oil", names: ["olive oil"], sr: "Oil, olive, salad or cooking" },
  // Dairy
  { key: "milk", names: ["milk", "दूध", "doodh", "full cream milk"], ifct: "Milk, whole, Cow", sr: "Milk, whole, 3.25% milkfat, with added vitamin D" },
  { key: "curd", names: ["curd", "dahi", "दही", "yogurt", "yoghurt"], sr: "Yogurt, plain, whole milk" },
  { key: "paneer", names: ["paneer", "पनीर", "cottage cheese"], ifct: "Paneer", sr: "Cheese, ricotta, whole milk" },
  { key: "cream", names: ["cream", "malai", "मलाई", "fresh cream", "क्रीम"], sr: "Cream, fluid, heavy whipping", gPerMl: 1 },
  { key: "condensed_milk", names: ["condensed milk", "milkmaid"], sr: "Milk, canned, condensed, sweetened" },
  { key: "cheese", names: ["cheese", "चीज़", "processed cheese"], sr: "Cheese, pasteurized process, American, fortified with vitamin D" },
  // Grains and flours
  { key: "rice", names: ["rice", "चावल", "chawal", "basmati", "basmati rice"], ifct: "Rice, raw, milled", sr: "Rice, white, long-grain, regular, raw, enriched" },
  { key: "atta", names: ["atta", "आटा", "wheat flour", "whole wheat flour", "gehun ka atta"], ifct: "Wheat flour, atta", sr: "Wheat flour, whole-grain (Includes foods for USDA's Food Distribution Program)" },
  { key: "maida", names: ["maida", "मैदा", "all purpose flour", "refined flour"], ifct: "Wheat flour, refined", sr: "Wheat flour, white, all-purpose, enriched, bleached" },
  { key: "sooji", names: ["sooji", "suji", "सूजी", "rava", "semolina"], ifct: "Wheat, semolina", sr: "Semolina, enriched" },
  { key: "besan", names: ["besan", "बेसन", "gram flour", "chickpea flour"], sr: "Chickpea flour (besan)" },
  { key: "poha", names: ["poha", "पोहा", "flattened rice", "chivda"], ifct: "Rice flakes", sr: "Rice, white, long-grain, regular, raw, enriched", gPerMl: 0.35 },
  { key: "oats", names: ["oats", "ओट्स", "rolled oats"], sr: "Cereals, oats, regular and quick, not fortified, dry" },
  { key: "cornflour", names: ["cornflour", "corn starch", "cornstarch", "कॉर्नफ्लोर"], sr: "Cornstarch" },
  { key: "bread", names: ["bread", "ब्रेड", "pav", "pao"], sr: "Bread, white, commercially prepared (includes soft bread crumbs)" },
  { key: "instant_noodles", names: ["maggi", "मैगी", "instant noodles", "maggi noodles", "noodles"], sr: "Soup, ramen noodle, any flavor, dry", pieceG: 70 },
  { key: "vermicelli", names: ["vermicelli", "seviyan", "सेवइयां", "semiya"], ifct: "Wheat, vermicelli", sr: "Pasta, dry, enriched" },
  // Pulses
  { key: "toor_dal", names: ["toor dal", "arhar dal", "अरहर दाल", "तूर दाल", "tuvar", "pigeon peas"], ifct: "Red gram, dal", sr: "Pigeon peas (red gram), mature seeds, raw" },
  { key: "moong_dal", names: ["moong dal", "मूंग दाल", "green gram", "mung"], ifct: "Green gram, dal", sr: "Mung beans, mature seeds, raw" },
  { key: "masoor_dal", names: ["masoor dal", "मसूर दाल", "red lentils", "lentils"], ifct: "Lentil dal", sr: "Lentils, pink or red, raw" },
  { key: "urad_dal", names: ["urad dal", "उड़द दाल", "black gram", "kali dal", "sabut urad", "whole black urad dal"], ifct: "Black gram, dal", sr: "Mungo beans, mature seeds, raw" },
  { key: "chana", names: ["chana dal", "चना दाल", "chana", "chole", "kabuli chana", "छोले", "chickpeas", "kala chana", "bengal gram"], ifct: "Bengal gram, dal", sr: "Chickpeas (garbanzo beans, bengal gram), mature seeds, raw" },
  { key: "rajma", names: ["rajma", "राजमा", "kidney beans"], ifct: "Rajmah, red", sr: "Beans, kidney, red, mature seeds, raw" },
  { key: "lobia", names: ["lobia", "लोबिया", "black eyed peas", "chawli"], ifct: "Cowpea, white", sr: "Cowpeas, common (blackeyes, crowder, southern), mature seeds, raw" },
  { key: "peanuts", names: ["peanuts", "मूंगफली", "moongphali", "groundnuts"], ifct: "Ground nut", sr: "Peanuts, all types, raw" },
  { key: "soya_chunks", names: ["soya chunks", "soya", "nutrela", "सोया"], sr: "Soy flour, defatted", approx: "soya chunks are defatted soy flour, shaped" },
  // Vegetables
  { key: "onion", names: ["onion", "प्याज", "प्याज़", "pyaz", "kanda"], ifct: "Onion, big", sr: "Onions, raw" },
  { key: "tomato", names: ["tomato", "टमाटर", "tamatar"], ifct: "Tomato, ripe, local", sr: "Tomatoes, red, ripe, raw, year round average" },
  { key: "tomato_puree", names: ["tomato puree", "टमाटर प्यूरी"], sr: "Tomato products, canned, puree, without salt added" },
  { key: "potato", names: ["potato", "आलू", "aloo"], ifct: "Potato, brown skin, big", sr: "Potatoes, flesh and skin, raw" },
  { key: "garlic", names: ["garlic", "लहसुन", "lehsun"], ifct: "Garlic, big clove", sr: "Garlic, raw" },
  { key: "ginger", names: ["ginger", "अदरक", "adrak"], ifct: "Ginger, fresh", sr: "Ginger root, raw" },
  { key: "ginger_garlic_paste", names: ["ginger garlic paste", "अदरक लहसुन का पेस्ट", "adrak lehsun paste"], ifct: "Garlic, big clove", sr: "Garlic, raw", approx: "taken as garlic (half of the paste is ginger, which is lighter)" },
  { key: "green_chilli", names: ["green chilli", "हरी मिर्च", "hari mirch", "green chili"], ifct: "Chillies, green - all varieties", sr: "Peppers, hot chili, green, raw", pieceG: 5 },
  { key: "coriander_leaves", names: ["coriander leaves", "हरा धनिया", "dhania", "cilantro", "dhaniya patta", "coriander"], ifct: "Coriander leaves", sr: "Coriander (cilantro) leaves, raw" },
  { key: "mint", names: ["mint", "पुदीना", "pudina"], ifct: "Mint leaves", sr: "Spearmint, fresh" },
  { key: "spinach", names: ["spinach", "पालक", "palak"], ifct: "Spinach", sr: "Spinach, raw" },
  { key: "peas", names: ["peas", "मटर", "matar", "green peas"], ifct: "Peas, fresh", sr: "Peas, green, raw" },
  { key: "cauliflower", names: ["cauliflower", "गोभी", "phool gobhi", "gobi"], ifct: "Cauliflower", sr: "Cauliflower, raw", gPerMl: 0.42 },
  { key: "cabbage", names: ["cabbage", "पत्ता गोभी", "patta gobhi", "band gobhi"], ifct: "Cabbage, green", sr: "Cabbage, raw" },
  { key: "carrot", names: ["carrot", "गाजर", "gajar"], ifct: "Carrot, orange", sr: "Carrots, raw" },
  { key: "capsicum", names: ["capsicum", "शिमला मिर्च", "shimla mirch", "bell pepper"], ifct: "Capsicum, green", sr: "Peppers, sweet, green, raw" },
  { key: "brinjal", names: ["brinjal", "बैंगन", "baingan", "eggplant"], ifct: "Brinjal - all varieties", sr: "Eggplant, raw" },
  { key: "okra", names: ["okra", "भिंडी", "bhindi", "lady finger"], ifct: "Ladies finger", sr: "Okra, raw" },
  { key: "bottle_gourd", names: ["bottle gourd", "लौकी", "lauki", "ghiya", "dudhi"], ifct: "Bottle gourd, elongate, pale green", sr: "Gourd, white-flowered (calabash), raw", pieceG: 700, gPerMl: 0.5 },
  { key: "cucumber", names: ["cucumber", "खीरा", "kheera"], ifct: "Cucumber, green, elongate", sr: "Cucumber, with peel, raw" },
  { key: "green_beans", names: ["beans", "फलियाँ", "french beans", "green beans"], ifct: "French beans, country", sr: "Beans, snap, green, raw", pieceG: 5, gPerMl: 0.42 },
  { key: "mushroom", names: ["mushroom", "मशरूम"], ifct: "Button mushroom, fresh", sr: "Mushrooms, white, raw" },
  { key: "corn", names: ["corn", "भुट्टा", "makka", "sweet corn"], ifct: "Maize, tender, sweet", sr: "Corn, sweet, yellow, raw" },
  { key: "pumpkin", names: ["pumpkin", "कद्दू", "kaddu", "sitaphal"], ifct: "Pumpkin, orange, round", sr: "Pumpkin, raw" },
  { key: "radish", names: ["radish", "मूली", "mooli"], ifct: "Radish, elongate, white skin", sr: "Radishes, raw" },
  { key: "beetroot", names: ["beetroot", "चुकंदर", "beet"], ifct: "Beet root", sr: "Beets, raw" },
  { key: "sweet_potato", names: ["sweet potato", "शकरकंद", "shakarkandi"], ifct: "Sweet potato, brown skin", sr: "Sweet potato, raw, unprepared (Includes foods for USDA's Food Distribution Program)" },
  { key: "methi_leaves", names: ["methi", "मेथी", "fenugreek leaves"], ifct: "Fenugreek leaves", sr: "Spinach, raw" },
  { key: "lemon", names: ["lemon", "नींबू", "nimbu", "lime", "lemon juice"], ifct: "Lemon, juice", sr: "Lemon juice, raw", pieceG: 30 },
  { key: "coconut", names: ["coconut", "नारियल", "nariyal", "fresh coconut", "grated coconut"], ifct: "Coconut, kernel, fresh", sr: "Nuts, coconut meat, raw", gPerMl: 0.4 },
  { key: "dry_coconut", names: ["dry coconut", "desiccated coconut", "copra", "सूखा नारियल"], ifct: "Coconut, kernal, dry", sr: "Nuts, coconut meat, dried (desiccated), not sweetened", gPerMl: 0.35 },
  { key: "coconut_milk", names: ["coconut milk", "नारियल का दूध"], sr: "Nuts, coconut milk, canned (liquid expressed from grated meat and water)" },
  { key: "tamarind", names: ["tamarind", "इमली", "imli"], ifct: "Tamarind, pulp", sr: "Tamarinds, raw" },
  // Fruit
  { key: "banana", names: ["banana", "केला", "kela"], ifct: "Banana, ripe, robusta", sr: "Bananas, raw" },
  { key: "mango", names: ["mango", "आम", "aam"], ifct: "Mango, ripe, banganapalli", sr: "Mangos, raw" },
  { key: "apple", names: ["apple", "सेब", "seb"], ifct: "Apple, big", sr: "Apples, raw, with skin (Includes foods for USDA's Food Distribution Program)" },
  // Sugar and salt
  { key: "salt", names: ["salt", "नमक", "namak", "sendha namak", "rock salt", "black salt", "kala namak"], sr: "Salt, table" },
  { key: "sugar", names: ["sugar", "चीनी", "cheeni", "shakkar", "powdered sugar"], sr: "Sugars, granulated" },
  { key: "jaggery", names: ["jaggery", "गुड़", "gud", "gur"], ifct: "Jaggery, cane", sr: "Sugars, brown" },
  { key: "honey", names: ["honey", "शहद", "shahad"], sr: "Honey" },
  // Spices (small amounts, counted all the same)
  { key: "turmeric", names: ["turmeric", "हल्दी", "haldi"], ifct: "Turmeric powder", sr: "Spices, turmeric, ground" },
  { key: "red_chilli", names: ["red chilli powder", "लाल मिर्च", "lal mirch", "chilli powder", "kashmiri mirch", "red chilli", "dry red chilli"], ifct: "Chillies, red", sr: "Spices, chili powder" },
  { key: "cumin", names: ["cumin", "जीरा", "jeera", "zeera", "cumin seeds", "jeera powder"], ifct: "Cumin seeds", sr: "Spices, cumin seed" },
  { key: "coriander_powder", names: ["coriander powder", "धनिया पाउडर", "dhania powder", "coriander seeds"], ifct: "Coriander seeds", sr: "Spices, coriander seed" },
  { key: "garam_masala", names: ["garam masala", "गरम मसाला", "masala", "sabzi masala", "chhole masala", "kitchen king"], indb: "BFP001", sr: "Spices, curry powder" },
  { key: "maggi_masala", names: ["maggi masala", "मैगी मसाला", "tastemaker"], sr: "Spices, curry powder", approx: "taken as a spice blend; the sachet's salt is in the noodles entry", pieceG: 5 },
  { key: "mustard_seeds", names: ["mustard seeds", "राई", "rai", "sarson"], ifct: "Mustard seeds", sr: "Spices, mustard seed, ground" },
  { key: "fenugreek_seeds", names: ["fenugreek seeds", "मेथी दाना", "methi dana"], ifct: "Fenugreek seeds", sr: "Spices, fenugreek seed" },
  { key: "black_pepper", names: ["black pepper", "काली मिर्च", "kali mirch", "pepper"], ifct: "Pepper, black", sr: "Spices, pepper, black" },
  { key: "cardamom", names: ["cardamom", "इलायची", "elaichi"], ifct: "Cardamom, green", sr: "Spices, cardamom" },
  { key: "cinnamon", names: ["cinnamon", "दालचीनी", "dalchini"], sr: "Spices, cinnamon, ground" },
  { key: "cloves", names: ["cloves", "लौंग", "laung"], ifct: "Cloves", sr: "Spices, cloves, ground" },
  { key: "bay_leaf", names: ["bay leaf", "तेज पत्ता", "tej patta"], sr: "Spices, bay leaf" },
  { key: "fennel", names: ["fennel", "सौंफ", "saunf"], sr: "Spices, fennel seed" },
  { key: "ajwain", names: ["ajwain", "अजवाइन", "carom seeds"], ifct: "Omum", sr: "Spices, dill seed" },
  { key: "kasuri_methi", names: ["kasuri methi", "कसूरी मेथी", "dried fenugreek leaves"], sr: "Spices, fenugreek seed", approx: "taken as fenugreek" },
  { key: "saffron", names: ["saffron", "केसर", "kesar"], sr: "Spices, saffron" },
  { key: "hing", names: ["hing", "हींग", "asafoetida"], ifct: "Asafoetida", sr: "Spices, garlic powder" },
  { key: "amchur", names: ["amchur", "अमचूर", "dry mango powder"], sr: "Spices, curry powder", approx: "neither IFCT nor USDA lists amchur; counted as a spice blend" },
  // Eggs, meat, fish
  { key: "egg", names: ["egg", "अंडा", "anda", "eggs"], ifct: "Egg, poultry, whole, raw", sr: "Egg, whole, raw, fresh" },
  { key: "chicken", names: ["chicken", "चिकन", "murgh"], ifct: "Chicken, poultry, leg, skinless", approx: "IFCT lists chicken by cut; curry-cut is taken as leg meat", sr: "Chicken, broilers or fryers, meat only, raw", pieceG: 40 },
  { key: "mutton", names: ["mutton", "मटन", "goat meat", "gosht", "lamb"], ifct: "Goat, shoulder, meat", sr: "Game meat, goat, raw", pieceG: 40 },
  { key: "fish", names: ["fish", "मछली", "machli", "rohu", "katla"], ifct: "Rohu", approx: "taken as rohu, the most common river fish", sr: "Fish, carp, raw", pieceG: 80 },
  { key: "prawns", names: ["prawns", "झींगा", "jhinga", "shrimp"], ifct: "Prawns, small", sr: "Crustaceans, shrimp, raw", pieceG: 12 },
  // Nuts and dried fruit
  { key: "cashew", names: ["cashew", "काजू", "kaju"], ifct: "Cashew nut", sr: "Nuts, cashew nuts, raw", pieceG: 1.5, gPerMl: 0.55 },
  { key: "almond", names: ["almonds", "बादाम", "badam", "almond"], ifct: "Almond", sr: "Nuts, almonds", pieceG: 1.2 },
  { key: "raisins", names: ["raisins", "किशमिश", "kishmish"], ifct: "Raisins, dried, golden", sr: "Raisins, golden, seedless", pieceG: 0.5, gPerMl: 0.6 },
  { key: "pistachio", names: ["pistachio", "पिस्ता", "pista"], ifct: "Pistachio nuts", sr: "Nuts, pistachio nuts, raw" },
  // Sauces and others
  { key: "ketchup", names: ["ketchup", "tomato sauce", "सॉस"], sr: "Catsup" },
  { key: "soy_sauce", names: ["soy sauce", "सोया सॉस"], sr: "Soy sauce made from soy (tamari)" },
  { key: "vinegar", names: ["vinegar", "सिरका", "sirka"], sr: "Vinegar, distilled" },
  { key: "tea", names: ["tea", "चाय पत्ती", "chai patti", "tea leaves"], sr: "Beverages, tea, black, brewed, prepared with tap water", approx: "counted as brewed tea" },
  { key: "water", names: ["water", "पानी", "paani", "pani"], sr: "Beverages, water, tap, drinking", gPerMl: 1 },
  // Only in IFCT (no USDA match): spoon and piece weights given here.
  { key: "curry_leaves", names: ["curry leaves", "करी पत्ता", "कढ़ी पत्ता", "kadi patta", "curry patta", "meetha neem"], ifct: "Curry leaves", gPerMl: 0.1, pieceG: 0.1 },
  { key: "khoa", names: ["khoa", "khoya", "mawa", "खोया", "मावा"], ifct: "Khoa", gPerMl: 0.6 },
  { key: "ragi", names: ["ragi", "रागी", "nachni", "finger millet"], ifct: "Ragi", gPerMl: 0.5 },
  { key: "bajra", names: ["bajra", "बाजरा", "pearl millet"], ifct: "Bajra", gPerMl: 0.5 },
  { key: "jowar", names: ["jowar", "ज्वार", "sorghum"], ifct: "Jowar", gPerMl: 0.5 },
  { key: "bitter_gourd", names: ["karela", "करेला", "bitter gourd"], ifct: "Bitter gourd, jagged, teeth ridges, short", pieceG: 100, gPerMl: 0.4 },
  { key: "drumstick", names: ["drumstick", "सहजन", "sahjan", "moringa"], ifct: "Drumstick", pieceG: 40 },
  { key: "parwal", names: ["parwal", "परवल", "pointed gourd"], ifct: "Parwar", pieceG: 30, gPerMl: 0.45 },
  { key: "tinda", names: ["tinda", "टिंडा"], ifct: "Tinda, tender", pieceG: 60, gPerMl: 0.45 },
  { key: "arbi", names: ["arbi", "अरबी", "colocasia", "taro"], ifct: "Colocasia", pieceG: 40, gPerMl: 0.6 },
  { key: "jimikand", names: ["jimikand", "जिमीकंद", "suran", "elephant yam"], ifct: "Yam, elephant", gPerMl: 0.6 },
  { key: "raw_banana", names: ["raw banana", "कच्चा केला", "kachcha kela", "plantain"], ifct: "Plantain, green", pieceG: 150, gPerMl: 0.6 },
  { key: "mustard_greens", names: ["sarson ka saag", "सरसों का साग", "mustard greens", "sarson saag"], ifct: "Mustard leaves", gPerMl: 0.12 },
  { key: "sesame", names: ["til", "तिल", "sesame", "sesame seeds"], ifct: "Gingelly seeds, white", gPerMl: 0.6 },
  { key: "poppy_seeds", names: ["khus khus", "खसखस", "poppy seeds", "khas khas"], ifct: "Poppy seeds", gPerMl: 0.55 },
  { key: "dates", names: ["dates", "खजूर", "khajoor", "khajur"], ifct: "Dates, dry, dark brown", pieceG: 8, gPerMl: 0.6 },
  { key: "black_cardamom", names: ["black cardamom", "बड़ी इलायची", "badi elaichi"], ifct: "Cardamom, black", pieceG: 1.5, gPerMl: 0.4 },
  { key: "nutmeg", names: ["nutmeg", "जायफल", "jaiphal"], ifct: "Nutmeg", gPerMl: 0.45 },
  { key: "raw_mango", names: ["raw mango", "कच्ची कैरी", "कैरी", "kairi", "keri", "कच्चा आम", "kachcha aam", "green mango"], ifct: "Mango, green, raw", pieceG: 200, gPerMl: 0.6 },
  { key: "collard_greens", names: ["haak", "हाक", "collard greens", "collard"], ifct: "Cabbage, collard greens", gPerMl: 0.15 },
  { key: "sattu", names: ["sattu", "सत्तू", "roasted gram flour"], ifct: "Bengal gram, dal", approx: "sattu is roasted chana dal, ground; counted as chana dal", gPerMl: 0.45 },
  // Cooked rice as a single ingredient (measured by USDA, not a recipe): a recipe that says "cooked" or "boiled" rice must not be counted as raw rice, which is about three times as dense.
  { key: "rice_cooked", names: ["boiled rice", "cooked rice", "steamed rice", "uble chawal", "pakka chawal", "pake chawal", "bhaat", "bhat", "भात", "उबले चावल", "पके चावल", "पका चावल"], sr: "Rice, white, long-grain, regular, enriched, cooked" },
  // Spice blends are bought and used as ingredients. IFCT and USDA list none; INDB gives each blend's composition.
  { key: "rasam_powder", names: ["rasam powder", "rasam masala", "रसम पाउडर"], indb: "BFP004", sr: "Spices, curry powder" },
  { key: "sambar_powder", names: ["sambar powder", "sambar masala", "सांभर मसाला", "सांभर पाउडर"], indb: "BFP005", sr: "Spices, curry powder" },
  // Common Indian raw foods IFCT does not list.
  { key: "small_onion", names: ["shallot", "shallots", "small onion", "sambar onion", "pearl onion", "chinna vengayam", "छोटा प्याज़"], ifct: "Onion, small", pieceG: 10 },
  { key: "sabudana", names: ["sabudana", "साबूदाना", "sago", "tapioca pearls", "tapioca"], sr: "Tapioca, pearl, dry", gPerMl: 0.65 },
  { key: "makhana", names: ["makhana", "मखाना", "fox nuts", "fox nut", "lotus seeds", "phool makhana"], sr: "Seeds, lotus seeds, dried", gPerMl: 0.12 },
  { key: "mace", names: ["mace", "जावित्री", "javitri"], ifct: "Mace", gPerMl: 0.35 },
];

const NUTRIENTS: Record<string, string> = { "1008": "kcal", "1003": "protein", "1004": "fat", "1258": "satFat", "1005": "carbs", "1079": "fibre", "2000": "sugar", "1093": "sodium" };

/** Minimal CSV reader for the SR files (quoted fields, no embedded newlines). */
function rows(file: string): string[][] {
  return readFileSync(file, "utf8")
    .split("\n")
    .slice(1)
    .filter(Boolean)
    .map((line) => {
      const out: string[] = [];
      let cur = "";
      let q = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i]!;
        if (ch === '"') {
          if (q && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else q = !q;
        } else if (ch === "," && !q) {
          out.push(cur);
          cur = "";
        } else cur += ch;
      }
      out.push(cur.replace(/\r$/, ""));
      return out;
    });
}

const dir = process.argv[2];
const ifctFile = process.argv[3];
const indbFile = process.argv[4];
if (!dir || !ifctFile || !indbFile) throw new Error("usage: bun scripts/build-nutrition.ts <SR Legacy CSV folder> <IFCT index.csv> <INDB xlsx>");
const indbByCode = new Map((await readIndb(indbFile)).map((r) => [r.code, r]));

// IFCT 2017: energy in kJ, sodium in g, the rest in g per 100 g edible portion.
const ifctRows = rows(ifctFile);
const ifctHead = readFileSync(ifctFile, "utf8").split("\n")[0]!.split(",").map((h) => h.replace(/^\uFEFF/, "").replace(/"/g, "").split("; ").at(-1)!.trim());
const col = (c: string) => {
  const i = ifctHead.indexOf(c);
  if (i < 0) throw new Error(`IFCT column ${c} not found`);
  return i;
};
const IFCT_COLS = { lang: col("lang"), grup: col("grup"), code: col("code"), protein: col("protcnt"), fat: col("fatce"), satFat: col("fasat"), carbs: col("choavldf"), fibre: col("fibtg"), sugar: col("fsugar"), sodium: col("na") };
const ifctByName = new Map(ifctRows.map((r) => [r[1]!, r]));
function ifctNutrients(r: string[]) {
  const n = (k: keyof typeof IFCT_COLS) => Number(r[IFCT_COLS[k]]) || 0;
  const protein = n("protein"), fat = n("fat"), carbs = n("carbs"), fibre = n("fibre");
  // Energy from IFCT's own factors (kJ/g): protein 17, fat 37, carbohydrate 17, fibre 8. The dataset's
  // energy column is empty for oils and ghee and out of line with the macros for a few foods, so it is not used.
  const kj = protein * 17 + fat * 37 + carbs * 17 + fibre * 8;
  return { kcal: Math.round(kj / 4.184), protein, fat, satFat: n("satFat"), carbs, fibre, sugar: n("sugar"), sodium: Math.round(n("sodium") * 1000 * 10) / 10 };
}
const byDesc = new Map(rows(join(dir, "food.csv")).map((r) => [r[2]!, r[0]!]));
const units = new Map(rows(join(dir, "measure_unit.csv")).map((r) => [r[0]!, r[1]!]));
const wanted = new Set<string>();
const missing: string[] = [];
for (const k of KITCHEN) {
  if (!k.ifct && !k.indb && !k.sr) missing.push(`${k.key}: no source`);
  if (k.indb && !indbByCode.has(k.indb)) missing.push(`${k.key}: INDB "${k.indb}"`);
  if (k.indb && indbByCode.get(k.indb)?.suspect) missing.push(`${k.key}: INDB ${k.indb} is not believable: ${indbByCode.get(k.indb)!.suspect}`);
  if (k.ifct && !ifctByName.has(k.ifct)) missing.push(`${k.key}: IFCT "${k.ifct}"`);
  if (!k.sr) continue;
  const id = byDesc.get(k.sr);
  if (!id) missing.push(`${k.key}: SR "${k.sr}"`);
  else wanted.add(id);
}
if (missing.length) {
  console.error("Not found:\n  " + missing.join("\n  "));
  process.exit(1);
}

const per100 = new Map<string, Record<string, number>>();
for (const r of rows(join(dir, "food_nutrient.csv"))) {
  const [, fdc, nid, amount] = r;
  if (!wanted.has(fdc!) || !NUTRIENTS[nid!]) continue;
  const m = per100.get(fdc!) ?? {};
  m[NUTRIENTS[nid!]!] = Number(amount);
  per100.set(fdc!, m);
}
// Household portions in grams: 1 tsp, 1 tbsp, 1 cup, one piece.
const portions = new Map<string, Record<string, number>>();
for (const r of rows(join(dir, "food_portion.csv"))) {
  const [, fdc, , amount, unitId, desc, modifier, grams] = r;
  if (!wanted.has(fdc!)) continue;
  const n = Number(amount) || 1;
  const g = Number(grams) / n;
  const label = `${units.get(unitId!) ?? ""} ${desc} ${modifier}`.toLowerCase();
  const p = portions.get(fdc!) ?? {};
  const set = (k: string) => (p[k] ??= Math.round(g * 100) / 100);
  if (/\btsp\b|teaspoon/.test(label)) set("tsp");
  else if (/\btbsp\b|tablespoon/.test(label)) set("tbsp");
  else if (/\bcup\b/.test(label) && !/chopped|sliced|pieces|diced|mashed|shredded|grated|packed/.test(label)) set("cup");
  else if (/\bcup\b/.test(label)) p.cupChopped ??= Math.round(g * 100) / 100;
  if (/\bmedium\b/.test(label) && !/slice|chopped|cup/.test(label)) set("piece");
  else if (/\b(clove|whole|large|small|pepper|egg|fruit|nut|stalk|leaf|item)\b/.test(label) && !/cup|slice|chopped/.test(label)) p.pieceAlt ??= Math.round(g * 100) / 100;
  portions.set(fdc!, p);
}

/** Grams per millilitre from the household portions: 1 cup = 240 ml, 1 tbsp = 15 ml, 1 tsp = 5 ml. */
function density(p: Record<string, number>): number | null {
  const g = p.cup ? p.cup / 240 : p.tbsp ? p.tbsp / 15 : p.tsp ? p.tsp / 5 : null;
  return g === null ? null : Math.round(g * 1000) / 1000;
}

const foods = KITCHEN.map((k) => {
  const id = k.sr ? byDesc.get(k.sr)! : "";
  const p = portions.get(id) ?? {};
  const n = per100.get(id) ?? {};
  const ifct = k.ifct ? ifctByName.get(k.ifct)! : null;
  const indb = !ifct && k.indb ? indbByCode.get(k.indb)! : null;
  return {
    key: k.key,
    names: k.names,
    source: ifct
      ? { db: "IFCT 2017", id: ifct[IFCT_COLS.code]!, description: k.ifct!, ...(k.approx ? { approx: k.approx } : {}) }
      : indb
        ? { db: "INDB 2024", id: indb.code, description: indb.name, ...(k.approx ? { approx: k.approx } : {}) }
        : { db: "USDA SR Legacy", id: id, description: k.sr!, ...(k.approx ? { approx: k.approx } : {}) },
    per100g: ifct
      ? ifctNutrients(ifct)
      : indb
        ? indb.per100g
        : { kcal: n.kcal ?? 0, protein: n.protein ?? 0, fat: n.fat ?? 0, satFat: n.satFat ?? 0, carbs: n.carbs ?? 0, fibre: n.fibre ?? 0, sugar: n.sugar ?? 0, sodium: n.sodium ?? 0 },
    grams: {
      ...(p.tsp ? { tsp: p.tsp } : {}),
      ...(p.tbsp ? { tbsp: p.tbsp } : {}),
      ...(p.cup ?? p.cupChopped ? { cup: p.cup ?? p.cupChopped } : {}),
      ...(k.pieceG ?? p.piece ?? p.pieceAlt ? { piece: k.pieceG ?? p.piece ?? p.pieceAlt } : {}),
    },
    gPerMl: k.gPerMl ?? density(p),
  };
});
// Every other raw food in IFCT, so an ingredient the list above does not name can still be counted.
// They match only when no food above does, and their spoon and cup weights are the usual for their group.
const GROUP_G_PER_ML: Record<string, number | null> = {
  "Cereals and Millets": 0.6, "Grain Legumes": 0.8, "Green Leafy Vegetables": 0.15, "Other Vegetables": 0.5, "Fruits": 0.6, "Roots and Tubers": 0.6,
  "Condiments and Spices": 0.45, "Nuts and Oil Seeds": 0.55, "Sugars": 0.85, "Mushrooms": 0.35, "Miscellaneous Foods": 1, "Milk and Milk Products": 1.03,
  "Egg and Egg Products": 1, "Edible Oils and Fats": 0.91,
};
const usedIfct = new Set(KITCHEN.map((k) => k.ifct).filter(Boolean));
const curated = new Set(KITCHEN.flatMap((k) => k.names.map((n) => n.toLowerCase())));
/**
 * Names from IFCT's list of local names, in the languages cooks here write in
 * (Hindi, English, Marathi, Gujarati, Bengali, Punjabi, Urdu, Tamil, Telugu,
 * Kannada, Malayalam). An entry can carry several prefixes: "H., Mar. Shingara".
 */
const LANGS = new Set(["H", "E", "Mar", "G", "B", "P", "U", "Tam", "Tel", "Kan", "Mal"]);
const localNames = (lang: string) =>
  lang
    .split(";")
    .map((x) => /^((?:[A-Z][a-z]*\.,?\s*)+)(.*)$/.exec(x.trim()))
    .filter((m): m is RegExpExecArray => !!m && m[1]!.split(/[.,\s]+/).some((p) => LANGS.has(p)))
    .flatMap((m) => m[2]!.split(","))
    .map((x) => x.replace(/\(.*?\)/g, "").replace(/\.$/, "").trim())
    .filter((x) => x.length > 3 && !curated.has(x.toLowerCase()));
const genericRows = ifctRows.filter((r) => !usedIfct.has(r[1]!) && !/-\s*\d+$/.test(r[1]!));
const heads = new Map<string, number>();
for (const r of genericRows) heads.set(r[1]!.split(",")[0]!.trim().toLowerCase(), (heads.get(r[1]!.split(",")[0]!.trim().toLowerCase()) ?? 0) + 1);
const generic = genericRows.map((r) => {
  const name = r[1]!.trim();
  const head = name.split(",")[0]!.trim();
  const names = [name.replace(/,/g, " ").replace(/\s+/g, " ")];
  if (head !== name && heads.get(head.toLowerCase()) === 1 && !curated.has(head.toLowerCase())) names.push(head);
  names.push(...localNames(r[IFCT_COLS.lang] ?? ""));
  return {
    key: "ifct_" + r[IFCT_COLS.code]!.toLowerCase(),
    names: [...new Set(names)],
    generic: true,
    source: { db: "IFCT 2017", id: r[IFCT_COLS.code]!, description: name },
    per100g: ifctNutrients(r),
    grams: {},
    gPerMl: GROUP_G_PER_ML[r[IFCT_COLS.grup] ?? ""] ?? null,
  };
});
foods.push(...(generic as typeof foods));

const out = join(import.meta.dir, "../../../packages/contracts/src/health/foods.json");
writeFileSync(
  out,
  JSON.stringify(
    {
      source: "Indian Food Composition Tables 2017 (NIN, ICMR); the Indian Nutrient Databank (Anuvaad) for cooked and prepared foods; USDA FoodData Central SR Legacy for the rest and for spoon and cup weights",
      sources: [
        { db: "IFCT 2017", cite: "Longvah T., Ananthan R., Bhaskarachary K., Venkaiah K. Indian Food Composition Tables 2017. National Institute of Nutrition (ICMR), Hyderabad.", via: "ifct2017 open dataset (npm @ifct2017/compositions, MIT), https://github.com/ifct2017/compositions" },
        { db: "INDB 2024", cite: "Vijayakumar A, Dubasi HB, Awasthi A, Jaacks LM. Development of an Indian Food Composition Database. Current Developments in Nutrition. 2024;103790. Indian Nutrient Databank, Anuvaad Solutions.", via: "https://www.anuvaad.org.in/indian-nutrient-databank/" },
        { db: "USDA SR Legacy", cite: "U.S. Department of Agriculture, FoodData Central, SR Legacy (April 2018). Public domain (CC0).", via: "https://fdc.nal.usda.gov/" },
      ],
      foods,
    },
    // Three decimals is more than any of the sources measure; keeps the file small for phones.
    (_k, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v),
  ) + "\n",
);
console.log(`${foods.length} foods → ${out}`);
console.log(`  ${KITCHEN.length} named kitchen foods + ${generic.length} more raw foods from IFCT`);
for (const f of foods.slice(0, KITCHEN.length)) if (!f.gPerMl) console.log(`  no spoon/cup weight: ${f.key}`);
