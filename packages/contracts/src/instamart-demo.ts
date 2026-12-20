/**
 * A pretend Instamart for demos and tests: the same tools and payload shapes
 * as Swiggy's Instamart MCP server, with a small made-up catalogue and prices,
 * one saved address and one cart. Nothing here reaches Swiggy; every order
 * and payment is simulated and the screens say so.
 *
 * Import as "@svaad/contracts/instamart-demo".
 */
import { InstamartError, type InstamartTools } from "./instamart";
import { words } from "./health/foods";

type Pack = { pack: string; price: number; mrp: number };
type Item = { id: string; name: string; brand: string; aliases: string[]; packs: Pack[]; outOfStock?: boolean };

const p = (pack: string, price: number, mrp = price) => ({ pack, price, mrp });

/** Made-up products and prices for common Indian kitchen ingredients. */
export const DEMO_CATALOGUE: Item[] = [
  { id: "paneer", name: "Fresh Paneer", brand: "Dairy Farm", aliases: ["paneer", "cottage cheese", "पनीर"], packs: [p("200 g", 95, 100), p("500 g", 225, 240)] },
  { id: "cream", name: "Fresh Cream", brand: "Dairy Farm", aliases: ["cream", "fresh cream", "malai", "क्रीम", "मलाई"], packs: [p("200 ml", 68, 72)] },
  { id: "butter", name: "Salted Butter", brand: "Dairy Farm", aliases: ["butter", "makhan", "मक्खन"], packs: [p("100 g", 58), p("500 g", 285, 290)] },
  { id: "ghee", name: "Pure Cow Ghee", brand: "Dairy Farm", aliases: ["ghee", "घी"], packs: [p("200 ml", 140, 150), p("1 l", 640, 680)] },
  { id: "curd", name: "Thick Curd", brand: "Dairy Farm", aliases: ["curd", "dahi", "yogurt", "yoghurt", "दही"], packs: [p("400 g", 45), p("1 kg", 99, 105)] },
  { id: "milk", name: "Toned Milk", brand: "Dairy Farm", aliases: ["milk", "doodh", "दूध"], packs: [p("500 ml", 28), p("1 l", 56)] },
  { id: "egg", name: "Farm Eggs", brand: "Henfresh", aliases: ["egg", "eggs", "anda", "अंडा", "अंडे"], packs: [p("6 pcs", 54, 60), p("12 pcs", 102, 115)] },
  { id: "onion", name: "Onion", brand: "Fresho", aliases: ["onion", "pyaz", "pyaaz", "प्याज़", "प्याज"], packs: [p("500 g", 22, 30), p("1 kg", 42, 55)] },
  { id: "tomato", name: "Tomato", brand: "Fresho", aliases: ["tomato", "tamatar", "टमाटर"], packs: [p("500 g", 19, 28), p("1 kg", 36, 50)] },
  { id: "potato", name: "Potato", brand: "Fresho", aliases: ["potato", "aloo", "आलू"], packs: [p("1 kg", 35, 45)] },
  { id: "ginger", name: "Ginger", brand: "Fresho", aliases: ["ginger", "adrak", "अदरक"], packs: [p("100 g", 16, 20)] },
  { id: "garlic", name: "Garlic", brand: "Fresho", aliases: ["garlic", "lehsun", "lahsun", "लहसुन"], packs: [p("100 g", 24, 30)] },
  { id: "ginger_garlic_paste", name: "Ginger Garlic Paste", brand: "Kitchen Co", aliases: ["ginger garlic paste", "adrak lehsun paste"], packs: [p("200 g", 45, 50)] },
  { id: "green_chilli", name: "Green Chilli", brand: "Fresho", aliases: ["green chilli", "green chili", "hari mirch", "हरी मिर्च"], packs: [p("100 g", 12, 15)] },
  { id: "coriander_leaves", name: "Coriander Leaves", brand: "Fresho", aliases: ["coriander leaves", "coriander", "dhania", "hara dhania", "cilantro", "धनिया"], packs: [p("100 g", 14, 20)] },
  { id: "mint", name: "Mint Leaves", brand: "Fresho", aliases: ["mint", "pudina", "पुदीना"], packs: [p("100 g", 15, 20)] },
  { id: "curry_leaves", name: "Curry Leaves", brand: "Fresho", aliases: ["curry leaves", "kadi patta", "करी पत्ता"], packs: [p("50 g", 10)] },
  { id: "lemon", name: "Lemon", brand: "Fresho", aliases: ["lemon", "lime", "nimbu", "नींबू"], packs: [p("4 pcs", 25, 32)] },
  { id: "capsicum", name: "Green Capsicum", brand: "Fresho", aliases: ["capsicum", "bell pepper", "shimla mirch", "शिमला मिर्च"], packs: [p("250 g", 28, 35)] },
  { id: "spinach", name: "Spinach", brand: "Fresho", aliases: ["spinach", "palak", "पालक"], packs: [p("250 g", 22, 30)] },
  { id: "peas", name: "Green Peas", brand: "Frozen Fresh", aliases: ["peas", "green peas", "matar", "मटर"], packs: [p("500 g", 75, 85)] },
  { id: "carrot", name: "Carrot", brand: "Fresho", aliases: ["carrot", "gajar", "गाजर"], packs: [p("500 g", 30, 40)] },
  { id: "cauliflower", name: "Cauliflower", brand: "Fresho", aliases: ["cauliflower", "gobi", "phool gobhi", "गोभी"], packs: [p("1 pc", 35, 45)] },
  { id: "cucumber", name: "Cucumber", brand: "Fresho", aliases: ["cucumber", "kheera", "खीरा"], packs: [p("500 g", 24, 30)] },
  { id: "rice", name: "Basmati Rice", brand: "Royal Grain", aliases: ["rice", "basmati", "chawal", "चावल"], packs: [p("1 kg", 135, 160), p("5 kg", 620, 750)] },
  { id: "atta", name: "Whole Wheat Atta", brand: "Golden Harvest", aliases: ["atta", "wheat flour", "whole wheat flour", "आटा"], packs: [p("1 kg", 55, 62), p("5 kg", 245, 280)] },
  { id: "maida", name: "Maida", brand: "Golden Harvest", aliases: ["maida", "all purpose flour", "refined flour", "मैदा"], packs: [p("500 g", 32, 38)] },
  { id: "besan", name: "Besan", brand: "Golden Harvest", aliases: ["besan", "gram flour", "chickpea flour", "बेसन"], packs: [p("500 g", 62, 70)] },
  { id: "sooji", name: "Sooji (Rava)", brand: "Golden Harvest", aliases: ["sooji", "suji", "rava", "semolina", "सूजी"], packs: [p("500 g", 38, 45)] },
  { id: "poha", name: "Poha", brand: "Golden Harvest", aliases: ["poha", "flattened rice", "पोहा"], packs: [p("500 g", 42, 50)] },
  { id: "toor_dal", name: "Toor Dal", brand: "Royal Grain", aliases: ["toor dal", "arhar dal", "tuvar dal", "dal", "अरहर"], packs: [p("1 kg", 165, 190)] },
  { id: "moong_dal", name: "Moong Dal", brand: "Royal Grain", aliases: ["moong dal", "मूंग दाल"], packs: [p("500 g", 78, 90)] },
  { id: "chana", name: "Kabuli Chana", brand: "Royal Grain", aliases: ["chana", "chickpeas", "chole", "kabuli chana", "छोले"], packs: [p("500 g", 85, 95)] },
  { id: "rajma", name: "Rajma", brand: "Royal Grain", aliases: ["rajma", "kidney beans", "राजमा"], packs: [p("500 g", 95, 110)] },
  { id: "cashew", name: "Cashews", brand: "Nutty", aliases: ["cashew", "cashews", "kaju", "काजू"], packs: [p("100 g", 120, 140)] },
  { id: "kasuri_methi", name: "Kasuri Methi", brand: "Spice Route", aliases: ["kasuri methi", "dried fenugreek leaves", "कसूरी मेथी"], packs: [p("25 g", 30, 35)] },
  { id: "cardamom", name: "Green Cardamom", brand: "Spice Route", aliases: ["cardamom", "elaichi", "इलायची"], packs: [p("25 g", 110, 125)] },
  { id: "jaggery", name: "Jaggery", brand: "Kitchen Co", aliases: ["jaggery", "gur", "गुड़"], packs: [p("500 g", 60, 70)] },
  { id: "coconut", name: "Grated Coconut", brand: "Fresho", aliases: ["coconut", "nariyal", "नारियल"], packs: [p("200 g", 45, 55)] },
  { id: "bread", name: "Whole Wheat Bread", brand: "Bakers", aliases: ["bread", "pav", "ब्रेड"], packs: [p("400 g", 45, 50)] },
  { id: "noodles", name: "Instant Noodles", brand: "Quick Bite", aliases: ["maggi", "noodles", "instant noodles"], packs: [p("4 x 70 g", 56, 60)] },
  { id: "chicken", name: "Chicken Curry Cut", brand: "Fresh Meats", aliases: ["chicken", "murgh", "चिकन"], packs: [p("500 g", 189, 220)] },
  { id: "peanuts", name: "Raw Peanuts", brand: "Royal Grain", aliases: ["peanut", "peanuts", "raw peanuts", "moongphali", "mungfali", "groundnut", "मूंगफली"], packs: [p("200 g", 42, 50), p("500 g", 98, 115)] },
  { id: "urad_dal", name: "Urad Dal", brand: "Royal Grain", aliases: ["urad dal", "urad", "उड़द"], packs: [p("500 g", 82, 95)] },
  { id: "sugar", name: "Sugar", brand: "Kitchen Co", aliases: ["sugar", "cheeni", "चीनी"], packs: [p("1 kg", 48, 55)] },
  { id: "salt", name: "Iodised Salt", brand: "Kitchen Co", aliases: ["salt", "namak", "नमक"], packs: [p("1 kg", 25, 28)] },
  { id: "oil", name: "Sunflower Oil", brand: "Kitchen Co", aliases: ["oil", "cooking oil", "sunflower oil", "refined oil", "तेल"], packs: [p("1 l", 155, 175)] },
  { id: "mustard_oil", name: "Kachi Ghani Mustard Oil", brand: "Kitchen Co", aliases: ["mustard oil", "sarson ka tel", "सरसों का तेल"], packs: [p("1 l", 175, 195)] },
  { id: "turmeric", name: "Turmeric Powder", brand: "Spice Route", aliases: ["turmeric", "haldi", "हल्दी"], packs: [p("100 g", 32, 38)] },
  { id: "red_chilli", name: "Red Chilli Powder", brand: "Spice Route", aliases: ["red chilli", "red chilli powder", "lal mirch", "chilli powder", "लाल मिर्च"], packs: [p("100 g", 38, 45)] },
  { id: "cumin", name: "Cumin Seeds", brand: "Spice Route", aliases: ["cumin", "jeera", "जीरा"], packs: [p("100 g", 55, 65)] },
  { id: "mustard_seeds", name: "Mustard Seeds", brand: "Spice Route", aliases: ["mustard seeds", "rai", "राई"], packs: [p("100 g", 22, 25)] },
  { id: "garam_masala", name: "Garam Masala", brand: "Spice Route", aliases: ["garam masala", "गरम मसाला"], packs: [p("100 g", 72, 80)] },
  { id: "coriander_powder", name: "Coriander Powder", brand: "Spice Route", aliases: ["coriander powder", "dhania powder", "धनिया पाउडर"], packs: [p("100 g", 30, 35)] },
  { id: "banana", name: "Robusta Banana", brand: "Fresho", aliases: ["banana", "kela", "केला"], packs: [p("6 pcs", 45, 55)] },
  { id: "apple", name: "Shimla Apple", brand: "Fresho", aliases: ["apple", "seb", "सेब"], packs: [p("4 pcs", 120, 140)] },
  { id: "brinjal", name: "Brinjal", brand: "Fresho", aliases: ["brinjal", "baingan", "eggplant", "बैंगन"], packs: [p("500 g", 30, 38)] },
  { id: "okra", name: "Lady Finger", brand: "Fresho", aliases: ["okra", "bhindi", "lady finger", "भिंडी"], packs: [p("250 g", 25, 32)] },
  { id: "mushroom", name: "Button Mushroom", brand: "Fresho", aliases: ["mushroom", "mushrooms", "मशरूम"], packs: [p("200 g", 45, 55)], outOfStock: true },
];

const MIN_ORDER = 99;
const ADDRESS = { id: "demo-home", addressLine: "12 Demo Lane, Indiranagar, Bengaluru", addressCategory: "Home", addressTag: "Home", phoneNumber: "" };

function matches(item: Item, query: string) {
  const q = words(query);
  if (!q.length) return 0;
  let best = 0;
  for (const alias of item.aliases) {
    const a = words(alias);
    const hit = a.filter(w => q.includes(w)).length;
    // The whole alias appears in the query ("green chilli" in "green chillies") beats a partial hit.
    const score = hit === a.length ? 10 + a.length : hit;
    best = Math.max(best, score);
  }
  return best;
}

function variation(item: Item, i: number) {
  const pk = item.packs[i]!;
  return {
    spinId: `demo-${item.id}-${i}`, skuId: `demo-sku-${item.id}-${i}`, quantityDescription: pk.pack,
    displayName: item.name, brandName: item.brand, price: { mrp: pk.mrp, offerPrice: pk.price },
    isInStockAndAvailable: !item.outOfStock, maxQuantity: 5,
  };
}

function find(spinId: string) {
  const m = /^demo-(.+)-(\d+)$/.exec(spinId);
  const item = m ? DEMO_CATALOGUE.find(c => c.id === m[1]) : undefined;
  return item && item.packs[Number(m![2])] ? { item, i: Number(m![2]) } : null;
}

const rupees = (n: number) => `₹${n}`;

/** A fresh demo store: one shopper, one cart, payments that succeed on the second check. */
export function demoInstamart(): InstamartTools {
  let cart: { spinId: string; quantity: number }[] = [];
  let orders = 0;
  const payments = new Map<string, number>();

  function cartData() {
    const items = cart.flatMap(({ spinId, quantity }) => {
      const f = find(spinId);
      if (!f) return [];
      const pk = f.item.packs[f.i]!;
      return [{
        spinId, skuId: `demo-sku-${f.item.id}-${f.i}`, productId: f.item.id, itemName: f.item.name, itemVariant: pk.pack,
        quantity, isInStockAndAvailable: !f.item.outOfStock, mrp: pk.mrp * quantity, discountedFinalPrice: pk.price * quantity,
      }];
    });
    const total = items.reduce((s, i) => s + i.discountedFinalPrice, 0);
    const delivery = total >= 199 || !total ? 0 : 25;
    const handling = total ? 9 : 0;
    return {
      selectedAddress: ADDRESS.addressLine,
      selectedAddressDetails: items.length ? { id: ADDRESS.id, address: ADDRESS.addressLine, area: "", name: "", mobile: "", annotation: "Home", category: "Home" } : undefined,
      cartTotalAmount: rupees(total + delivery + handling),
      items,
      billBreakdown: {
        lineItems: [{ label: "Item total", value: rupees(total) }, { label: "Delivery fee", value: delivery ? rupees(delivery) : "Free" }, { label: "Handling fee", value: rupees(handling) }],
        toPay: { label: "To pay", value: rupees(total + delivery + handling) },
      },
      cartAbsent: !items.length,
      ...(items.length && total < MIN_ORDER ? { cartWarning: { statusCode: 1, message: `Add items worth ${rupees(MIN_ORDER - total)} more to place this order (₹${MIN_ORDER} minimum).` } } : {}),
    };
  }

  const tools: Record<string, (args: Record<string, unknown>) => unknown> = {
    get_addresses: () => ({ addresses: [ADDRESS], pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1, hasMore: false }, resolution: { defaultAddressId: ADDRESS.id, resolutionSource: "ranked_saved_address", needsUserClarification: false, candidateAddressIds: [ADDRESS.id] } }),
    search_products: (args) => {
      const query = String(args.query ?? "");
      const ranked = DEMO_CATALOGUE.map(item => ({ item, score: matches(item, query) })).filter(r => r.score > 0).sort((a, b) => b.score - a.score);
      return {
        nextOffset: "",
        products: ranked.slice(0, 4).map(({ item }) => ({
          displayName: item.name, brand: item.brand, inStock: !item.outOfStock, isAvail: true, productId: item.id, parentProductId: item.id,
          variations: item.packs.map((_, i) => variation(item, i)),
        })),
      };
    },
    get_cart: () => cartData(),
    update_cart: (args) => {
      const items = Array.isArray(args.items) ? args.items as { spinId: string; quantity: number }[] : [];
      if (!items.length) throw new InstamartError("upstream", "Cart must contain at least one item.", 400);
      const removed: unknown[] = [];
      cart = [];
      for (const i of items) {
        const f = find(String(i.spinId));
        if (!f) continue;
        if (f.item.outOfStock) removed.push({ ...variation(f.item, f.i), itemName: f.item.name });
        else cart.push({ spinId: String(i.spinId), quantity: Math.min(5, Math.max(1, Number(i.quantity) || 1)) });
      }
      return { ...cartData(), removedOutOfStockItems: removed };
    },
    clear_cart: () => {
      cart = [];
      return { success: true };
    },
    get_payment_options: () => ({
      platforms: {
        mobile: { groupName: "UPI", methods: [{ id: "demo-upi-app", displayName: "UPI app (demo)", kind: "intent" }] },
        desktop: { groupName: "UPI", methods: [{ id: "PayWithQR", displayName: "Scan UPI QR (demo)", kind: "qr" }] },
      },
      cod: { available: true, id: "COD", displayName: "Cash on delivery" },
      agenticPaymentEligible: true,
      allMethods: [],
      placeOrderToolName: "checkout",
    }),
    checkout: (args) => {
      const data = cartData();
      if (!data.items.length) throw new InstamartError("upstream", "Your cart is empty.", 400);
      if (data.cartWarning) throw new InstamartError("upstream", data.cartWarning.message, 400);
      if (args.addressId !== ADDRESS.id) throw new InstamartError("upstream", "Pick a saved address.", 400);
      const orderId = `DEMO-${String(++orders).padStart(4, "0")}`;
      const total = Number(data.billBreakdown.toPay.value.replace(/\D/g, ""));
      cart = [];
      if (args.paymentMethod === "UPI") {
        const paasId = `demo-paas-${orders}`;
        payments.set(paasId, 0);
        return { orderId, transactionId: paasId, paasId, upiIntentUrl: "", bridgeUrl: undefined, isQrFlow: !!args.generateUPIQR, pollingIntervalInMs: 2000, maxTimeToPollForInMs: 60_000, paymentMethod: "UPI", status: "PENDING_PAYMENT", cartTotal: total, message: "Demo payment started. No money moves." };
      }
      return { orderId, status: "PLACED", paymentMethod: String(args.paymentMethod ?? "COD"), cartTotal: total, message: "Demo order placed. Nothing was ordered from Swiggy and nothing was charged." };
    },
    check_payment_status: (args) => {
      const paasId = String(args.paasId ?? "");
      const seen = payments.get(paasId);
      if (seen === undefined) throw new InstamartError("upstream", "Unknown payment.", 400);
      payments.set(paasId, seen + 1);
      const done = seen >= 1;
      return { paasId, status: done ? "success" : "pending", terminal: done, isTerminalSuccess: done, isTerminalFailure: false, confirmed: done, orderId: args.orderId };
    },
    confirm_order: () => ({ success: true }),
  };

  return {
    demo: true,
    async call(name, args) {
      const tool = tools[name];
      if (!tool) throw new InstamartError("upstream", `The demo store has no ${name}.`, 400);
      return structuredClone(tool(args));
    },
  };
}
