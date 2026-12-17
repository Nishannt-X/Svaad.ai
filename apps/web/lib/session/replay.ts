/**
 * Demo capture session. A scripted kitchen conversation that emits the same
 * ServerMessages as the realtime service, so the live screen cannot tell the
 * difference. The script shows the brain's hard cases: the cook declines to
 * give her name while naming the dish, says "itna" for a quantity, and Svaad
 * asks once to see the tadka on camera. Quantities are only ever filled from
 * what the cook says or what the camera shows.
 */
import {
  emptyLedger,
  type ClientMessageInput,
  type Moment,
  type Photo,
  type RecipeLedger,
  type ServerMessage,
  type ServerMessageOf,
} from "@svaad/contracts";
import type { Emit, Link } from "./link";
import { load, save } from "../api/store";

type Ledger = RecipeLedger;
type Ingredient = Ledger["ingredients"][number];
type Step = Ledger["steps"][number];
type Provenance = Ingredient["quantity"]["provenance"];

export interface ReplayOptions {
  /** Language of Svaad's voice. The cook's lines are always her own words. */
  lang: "hi" | "en" | "hinglish";
  /** Continue this draft instead of starting a new recipe. */
  base?: Ledger | null;
  /** Speak a Svaad line aloud; resolve when finished. Omit for silent runs. */
  speak?: (text: string, lang: "hi" | "en") => { done: Promise<void>; cancel: () => void };
  /** Multiply every delay (tests use a small value). */
  speed?: number;
  /** A stand-in JPEG (base64) when the device camera is off. */
  standIn?: () => Promise<string | null>;
}

export interface DemoLink extends Link {
  /** English (or Hindi) gloss for a Svaad or cook line, by utteranceId. */
  gloss(utteranceId: string): string | undefined;
}

const MODEL = "moonshotai.kimi-k2.5";
const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

class Cancelled extends Error {}

/** Where a demo session's moments are kept, for "How Svaad understood it". */
export const demoStoryKey = (recipeId: string) => "story." + recipeId;

export function startReplay(opts: ReplayOptions, raw: Emit): DemoLink {
  let closed = false;
  // Keep the session's moments as they happen, the way the service keeps its timeline.
  const started = Date.now();
  const moments: Moment[] = [];
  const mark = (m: Omit<Moment, "t" | "hi" | "note" | "imageUrl"> & Partial<Moment>) =>
    moments.push({ hi: null, note: null, imageUrl: null, ...m, t: Math.round((Date.now() - started) / 100) / 10 });
  const record = (m: ServerMessage) => {
    if (m.type === "stt.final") mark({ kind: "cook", text: m.text });
    else if (m.type === "agent.say") mark({ kind: "svaad", text: m.text });
    else if (m.type === "agent.note") mark({ kind: "note", note: m.kind, text: m.text.en, hi: m.text.hi });
    else if (m.type === "photo.saved") mark({ kind: "photo", text: m.photo.caption?.en ? `Picture kept: ${m.photo.caption.en}` : "Picture kept", hi: m.photo.caption?.hi ? `फ़ोटो रखी: ${m.photo.caption.hi}` : null, imageUrl: m.photo.url });
    else if (m.type === "session.ended") {
      const sessions = load<{ sessions: unknown[] }>(demoStoryKey(m.recipeId), { sessions: [] }).sessions;
      const n = (k: Moment["kind"]) => moments.filter((x) => x.kind === k).length;
      sessions.push({
        sessionId: "demo-" + started,
        startedAt: new Date(started).toISOString(),
        durationSec: Math.round((Date.now() - started) / 1000),
        moments,
        counts: { heard: n("cook"), said: n("svaad"), seen: n("seen") + n("looked"), photos: n("photo"), notes: n("note") },
        review: null,
      });
      const story = { recipeId: m.recipeId, sessions: sessions.slice(-3) };
      save(demoStoryKey(m.recipeId), story);
      // Pictures can be too big for browser storage; keep the moments without them then.
      if (!load(demoStoryKey(m.recipeId), null))
        save(demoStoryKey(m.recipeId), JSON.parse(JSON.stringify(story, (k, v) => (k === "imageUrl" ? null : v))));
    }
  };
  const emit: Emit = (m) => {
    if (closed) return;
    record(m);
    raw(m);
  };
  const speed = opts.speed ?? 1;
  const glosses = new Map<string, string>();
  const waiters = new Set<{ match: (m: ClientMessageInput) => boolean; resolve: (m: ClientMessageInput | null) => void }>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let cancelled = false;
  let interrupt: (() => void) | null = null;
  const svaadLang: "hi" | "en" = opts.lang === "en" ? "en" : "hi";

  const now = () => new Date().toISOString();
  const ledger: Ledger = opts.base
    ? structuredClone(opts.base)
    : emptyLedger("local-" + uid());
  const recipeId = ledger.id;

  const wait = (ms: number) =>
    new Promise<void>((ok, fail) => {
      if (cancelled) return fail(new Cancelled());
      const t = setTimeout(() => {
        timers.delete(t);
        if (cancelled) fail(new Cancelled());
        else ok();
      }, ms * speed);
      timers.add(t);
    });

  /** Wait for a client message, or null after the timeout. */
  const waitFor = (match: (m: ClientMessageInput) => boolean, timeoutMs: number) =>
    new Promise<ClientMessageInput | null>((resolve, fail) => {
      if (cancelled) return fail(new Cancelled());
      const w = {
        match,
        resolve: (m: ClientMessageInput | null) => {
          waiters.delete(w);
          clearTimeout(t);
          if (cancelled) fail(new Cancelled());
          else resolve(m);
        },
      };
      const t = setTimeout(() => w.resolve(null), timeoutMs * Math.max(speed, 0.05));
      waiters.add(w);
    });

  const update = (changes: string[]) => {
    ledger.version++;
    ledger.updatedAt = now();
    emit({ type: "ledger.update", ledger: structuredClone(ledger), changes });
  };

  const state = (s: ServerMessageOf<"agent.state">["state"]) => emit({ type: "agent.state", state: s });

  // What the cook said last and when, so values can show where they came from.
  const began = Date.now();
  let heard = { words: "", t: 0 };
  const proof = () => ({ sessionId: "demo", t: heard.t, words: heard.words, frameKey: null, via: "live" as const, at: now() });
  /** A chip for the "thinking" strip. */
  const note = (kind: ServerMessageOf<"agent.note">["kind"], en: string, hi: string) => emit({ type: "agent.note", id: uid(), kind, text: { en, hi } });

  /** The cook speaks: partial captions word by word, then the final. */
  const cook = async (text: string, gloss?: string) => {
    heard = { words: text, t: Math.round((Date.now() - began) / 1000) };
    const utteranceId = uid();
    if (gloss) glosses.set(utteranceId, gloss);
    state("listening");
    const words = text.split(" ");
    for (let i = 1; i <= words.length; i++) {
      emit({ type: "stt.partial", utteranceId, text: words.slice(0, i).join(" ") });
      await wait(230 + (words[i - 1].length > 6 ? 90 : 0));
    }
    emit({ type: "stt.final", utteranceId, text, lang: "hi" });
    await wait(320);
  };

  let turn = 0;
  /** Svaad thinks, then says a line (text in her language, gloss in the other). */
  const svaad = async (hi: string, en: string, intent = "ask", think = 900) => {
    state("thinking");
    const t0 = Date.now();
    await wait(think);
    const utteranceId = uid();
    const text = svaadLang === "en" ? en : hi;
    glosses.set(utteranceId, svaadLang === "en" ? hi : en);
    emit({ type: "agent.say", utteranceId, text, lang: svaadLang === "en" ? "en" : "hinglish", intent });
    const llmMs = Math.round((Date.now() - t0) / Math.max(speed, 0.001));
    emit({
      type: "turn.metrics",
      turnId: "t" + ++turn,
      sttFinalMs: 180 + ((turn * 37) % 90),
      llmMs: Math.min(llmMs, 1400),
      ttsFirstAudioMs: 240 + ((turn * 53) % 120),
      totalMs: Math.min(llmMs, 1400) + 420 + ((turn * 71) % 160),
      model: MODEL,
    });
    state("speaking");
    // Speak aloud when we can; never let the script depend on speech events.
    const estimate = Math.max(1400, text.length * (svaadLang === "en" ? 62 : 78));
    const voice = speed >= 0.5 ? opts.speak?.(text, svaadLang) : undefined;
    await new Promise<void>((ok, fail) => {
      let settled = false;
      const end = () => {
        if (settled) return;
        settled = true;
        interrupt = null;
        timers.delete(t);
        clearTimeout(t);
        if (cancelled) fail(new Cancelled());
        else ok();
      };
      const t = setTimeout(end, (voice ? estimate * 1.8 : estimate) * speed);
      timers.add(t);
      voice?.done.then(() => setTimeout(end, 250));
      interrupt = () => {
        voice?.cancel();
        if (!cancelled) emit({ type: "tts.stop", utteranceId });
        end();
      };
    });
    state("listening");
  };

  const ing = (
    key: string,
    en: string,
    hi: string,
    words: string,
    provenance: Provenance,
    amount: number | null = null,
    unit: string | null = null,
    prep?: [string, string],
  ): Ingredient => {
    const existing = ledger.ingredients.find((i) => i.id === key);
    const next: Ingredient = {
      id: key,
      name: { en, hi },
      quantity: { amount, unit, text: words, provenance, note: null, evidence: provenance === "missing" ? null : proof() },
      prep: prep ? { en: prep[0], hi: prep[1] } : null,
      optional: false,
    };
    if (existing) Object.assign(existing, next);
    else ledger.ingredients.push(next);
    return next;
  };

  const step = (key: string, en: string, hi: string, extra: Partial<Step> = {}): Step => {
    const existing = ledger.steps.find((s) => s.id === key);
    if (existing) {
      Object.assign(existing, extra);
      return existing;
    }
    const s: Step = {
      id: key,
      order: ledger.steps.length + 1,
      action: { en, hi },
      ingredientIds: [],
      utensilIds: [],
      durationSec: null,
      durationText: null,
      durationProvenance: "missing",
      heat: null,
      sensoryCues: [],
      photos: [],
      tips: [],
      startedAt: null,
      cueAt: null,
      timedSec: null,
      evidence: proof(),
      ...extra,
    };
    ledger.steps.push(s);
    return s;
  };

  const ask = (id: string, refId: string | null, en: string, hi: string) => {
    ledger.openQuestions.push({
      id,
      about: refId ? "ingredient" : "other",
      refId,
      question: { en, hi },
      status: "open",
      askedCount: 0,
    });
  };
  const asked = (id: string) => {
    const q = ledger.openQuestions.find((x) => x.id === id);
    if (q) {
      q.status = "asked";
      q.askedCount++;
    }
  };
  const answered = (id: string) => {
    const q = ledger.openQuestions.find((x) => x.id === id);
    if (q) q.status = "answered";
  };

  /** Ask for the camera. Returns the JPEG if the cook showed it. */
  const look = async (hi: string, en: string, reason: string, stepId: string) => {
    await svaad(hi, en, "camera", 700);
    const requestId = uid();
    const pending = waitFor(
      (m) => (m.type === "camera.frame" || m.type === "camera.unavailable") && m.requestId === requestId,
      45000,
    );
    pending.catch(() => undefined);
    emit({ type: "agent.request_camera", requestId, reason, prompt: svaadLang === "en" ? en : hi, stepId });
    state("watching");
    const reply = await pending;
    return reply && reply.type === "camera.frame" ? reply.jpeg : null;
  };

  const savePhoto = (jpeg: string, s: Step, en: string, hi: string) => {
    const photo: Photo = {
      id: uid(),
      key: "local/" + recipeId + "/" + s.id,
      url: "data:image/jpeg;base64," + jpeg,
      stepId: s.id,
      caption: { en, hi },
      source: "agent",
      takenAt: now(),
    };
    s.photos.push(photo);
    emit({ type: "photo.saved", photo });
  };

  /** A new recipe: masala Maggi, the way one cook makes it. */
  const fresh = async () => {
    await wait(700);
    await svaad(
      "नमस्ते जी! मैं Svaad हूँ। आज आप क्या बना रही हैं? और आपका शुभ नाम?",
      "Namaste! I'm Svaad. What are you cooking today? And may I have your name?",
      "greet",
      500,
    );
    await wait(500);
    await cook(
      "नाम की ज़रूरत नहीं है, मैं बस आज आपको मैगी बनाना सिखाऊँगी।",
      "No need for my name, I'll just teach you how to make Maggi today.",
    );
    state("thinking");
    await wait(600);
    ledger.cook = { ...ledger.cook, mode: "anonymous", name: null, addressAs: "aap" };
    ledger.dish = { ...ledger.dish, name: { hi: "मैगी", en: "Maggi" }, category: "snack", diet: "veg" };
    ledger.language = "hinglish";
    update(["Dish: Maggi", "Cook stays anonymous"]);
    await svaad(
      "ठीक है जी, मैगी! कितने लोगों के लिए बना रही हैं?",
      "Of course, Maggi it is. How many people are you making it for?",
      "ask",
      500,
    );
    await wait(400);
    await cook("दो लोगों के लिए। दो पैकेट मैगी।", "For two people. Two packets of Maggi.");
    ledger.servings = { count: 2, text: "दो लोग", provenance: "said" };
    ing("noodles", "Maggi noodles", "मैगी नूडल्स", "दो पैकेट", "said", 2, "packet");
    update(["Servings: 2", "Added Maggi noodles · 2 packets"]);
    await svaad("अच्छा। सबसे पहले क्या करती हैं?", "Got it. What do you do first?", "ask", 700);
    await wait(500);
    await cook(
      "पहले कढ़ाई में थोड़ा सा तेल, फिर आधा चम्मच जीरा।",
      "First a little oil in the kadhai, then half a spoon of cumin.",
    );
    ing("oil", "Oil", "तेल", "थोड़ा सा", "estimated");
    ing("jeera", "Cumin", "जीरा", "आधा चम्मच", "said", 0.5, "tsp");
    const s1 = step("s1", "Heat a little oil in the kadhai and add the cumin.", "कढ़ाई में थोड़ा तेल गरम करें और जीरा डालें।", {
      ingredientIds: ["oil", "jeera"],
      heat: "medium",
    });
    update(["Added oil · cook's estimate", "Added cumin · ½ tsp", "Step 1"]);
    note("estimate", "Kept as an estimate: “थोड़ा सा” (Oil)", "अंदाज़ा माना: “थोड़ा सा” (तेल)");
    state("listening");
    await wait(900);
    await cook(
      "जीरा चटक गया, अब एक प्याज़ बारीक कटा हुआ डालो।",
      "The cumin has crackled, now add one finely chopped onion.",
    );
    s1.sensoryCues.push({ en: "The cumin crackles", hi: "जीरा चटक जाए" });
    ing("onion", "Onion", "प्याज़", "एक", "said", 1, "piece", ["finely chopped", "बारीक कटा"]);
    const s2 = step("s2", "Add the chopped onion and fry it.", "कटा प्याज़ डालकर भूनें।", { ingredientIds: ["onion"], heat: "medium" });
    update(["Added onion · 1, finely chopped", "Step 2"]);
    note("clock", "Clock started: Fry the onion", "घड़ी शुरू: प्याज़ भूनना");
    await wait(500);

    // The look that matters: Svaad asks once to see the onion colour.
    const jpeg = await look(
      "एक बारी कैमरे में दिखा दीजिए, प्याज़ का रंग कैसा होना चाहिए?",
      "Could you show me on camera once? What colour should the onion be?",
      "check onion colour for the tadka",
      "s2",
    );
    state("thinking");
    if (jpeg) {
      await wait(900);
      s2.sensoryCues.push({ en: "Onions golden brown, edges a little darker", hi: "प्याज़ सुनहरा भूरा, किनारे थोड़े गहरे" });
      savePhoto(jpeg, s2, "Onions at the right colour", "सही रंग पर प्याज़");
      update(["Seen on camera: golden brown onions", "Photo added to step 2"]);
      note("clip", "Picture kept: golden brown onions (step 2)", "फ़ोटो रखी: सुनहरा प्याज़ (चरण 2)");
      await svaad(
        "सुनहरा भूरा, बिल्कुल सही। ये फ़ोटो किताब में लगा दूँगा।",
        "Golden brown, just right. I'll put this photo in the book.",
        "acknowledge",
        300,
      );
    } else {
      await svaad(
        "कोई बात नहीं। बस बता दीजिए, रंग कैसा होना चाहिए?",
        "No problem. Just tell me, what colour should it be?",
        "ask",
        300,
      );
      await wait(400);
      await cook("सुनहरा भूरा हो जाए, बस।", "Just until it turns golden brown.");
      s2.sensoryCues.push({ en: "Onions golden brown", hi: "प्याज़ सुनहरा भूरा" });
      update(["Cue: golden brown onions"]);
    }
    await wait(600);
    await cook(
      "अब एक टमाटर, और मसाला अंदाज़ से, थोड़ी लाल मिर्च, थोड़ा गरम मसाला।",
      "Now one tomato, and the masala by feel: a little red chilli, a little garam masala.",
    );
    ing("tomato", "Tomato", "टमाटर", "एक", "said", 1, "piece", ["chopped", "कटा"]);
    ing("chilli", "Red chilli powder", "लाल मिर्च", "थोड़ी, अंदाज़ से", "estimated");
    ing("garam", "Garam masala", "गरम मसाला", "थोड़ा, अंदाज़ से", "estimated");
    ledger.dish = { ...ledger.dish, name: { hi: "मसाला मैगी", en: "Masala Maggi" } };
    step("s3", "Add the tomato, red chilli and garam masala. Cook until soft.", "टमाटर, लाल मिर्च और गरम मसाला डालकर नरम होने तक पकाएँ।", {
      ingredientIds: ["tomato", "chilli", "garam"],
    });
    update(["Dish: Masala Maggi", "Added tomato · 1", "Added red chilli · andaaz", "Added garam masala · andaaz", "Step 3"]);
    state("listening");
    await wait(700);
    await cook("फिर पानी इतना डालो।", "Then add this much water.");
    ing("water", "Water", "पानी", "इतना", "missing");
    ask("q-water", "water", "How much water?", "कितना पानी?");
    update(["Water · amount missing"]);
    note("asked", "Remembering the question: how much: Water", "सवाल याद रखा: पानी कितना");
    asked("q-water");
    await svaad("इतना मतलब कितना? एक कप, दो कप?", "'This much' meaning how much? One cup, two cups?", "ask", 600);
    await wait(300);
    await cook("डेढ़ कप।", "One and a half cups.");
    ing("water", "Water", "पानी", "डेढ़ कप", "said", 1.5, "cup");
    answered("q-water");
    const s4 = step("s4", "Pour in the water and bring it to a boil.", "पानी डालकर उबाल आने दें।", { ingredientIds: ["water"], heat: "high" });
    s4.sensoryCues.push({ en: "Water at a rolling boil", hi: "पानी में तेज़ उबाल" });
    update(["Water · 1½ cups", "Step 4"]);
    note("filled", "Filled a gap: Water, डेढ़ कप", "खाली जगह भरी: पानी, डेढ़ कप");
    await wait(700);
    await cook(
      "उबाल आए तो मैगी तोड़ के डालो, और मसाला।",
      "When it boils, break in the Maggi, and the masala.",
    );
    ing("tastemaker", "Maggi masala", "मैगी मसाला", "", "missing");
    ask("q-masala", "tastemaker", "How many masala sachets?", "मसाले के कितने पैकेट?");
    const s5 = step("s5", "Break the noodles into the boiling water and add the Maggi masala.", "उबलते पानी में मैगी तोड़कर डालें और मसाला मिलाएँ।", {
      ingredientIds: ["noodles", "tastemaker"],
    });
    update(["Step 5", "Maggi masala · amount missing"]);
    asked("q-masala");
    await svaad("मैगी मसाला कितने पैकेट डालती हैं? दोनों?", "How many Maggi masala sachets do you add? Both?", "ask", 700);
    await wait(300);
    await cook("हाँ, दोनों पैकेट।", "Yes, both sachets.");
    ing("tastemaker", "Maggi masala", "मैगी मसाला", "दोनों पैकेट", "said", 2, "sachet");
    answered("q-masala");
    update(["Maggi masala · 2 sachets"]);
    note("filled", "Filled a gap: Maggi masala, दोनों पैकेट", "खाली जगह भरी: मैगी मसाला, दोनों पैकेट");
    await wait(500);
    await cook("बस दो मिनट पकने दो।", "Just let it cook for two minutes.");
    Object.assign(s5, { durationSec: 120, durationText: "दो मिनट", durationProvenance: "said" as const });
    update(["Step 5 · 2 minutes"]);
    emit({ type: "timer.set", timerId: "t-maggi", seconds: 120, label: { en: "Maggi", hi: "मैगी" }, stepId: "s5" });
    await svaad("दो मिनट का टाइमर लगा दिया है।", "I've set a two-minute timer.", "confirm", 500);
    // A finished-dish photo: Svaad asks, the cook takes it (or skips).
    const photoId = uid();
    const pendingShot = waitFor((m) => (m.type === "camera.frame" || m.type === "camera.unavailable") && m.requestId === photoId, 60000);
    pendingShot.catch(() => undefined);
    await svaad("तैयार मैगी की एक फ़ोटो ले लीजिए।", "Take a photo of the finished Maggi.", "ask", 300);
    emit({ type: "agent.capture_photo", requestId: photoId, prompt: "तैयार मैगी की एक फ़ोटो ले लीजिए।", stepId: "s5", caption: { en: "Masala Maggi in the kadhai", hi: "कढ़ाई में मसाला मैगी" } });
    const shot = await pendingShot;
    if (shot && shot.type === "camera.frame") {
      savePhoto(shot.jpeg, s5, "Masala Maggi in the kadhai", "कढ़ाई में मसाला मैगी");
      update(["Photo added to step 5"]);
    }
    await wait(600);
    await cook(
      "पानी थोड़ा कम ही रखना, मैगी सूखी अच्छी लगती है।",
      "Keep the water a little less, Maggi tastes better dry.",
    );
    ledger.tips.push({ id: "tip-dry", text: { en: "Keep the water a little less; Maggi tastes better dry.", hi: "पानी थोड़ा कम रखें, सूखी मैगी अच्छी लगती है।" }, stepId: "s4" });
    ledger.dish = {
      ...ledger.dish,
      description: { en: "Two-minute noodles with a cumin, onion and tomato tadka.", hi: "जीरा, प्याज़ और टमाटर के तड़के वाली मैगी।" },
    };
    update(["Tip: keep the water a little less"]);
    await svaad(
      "बहुत बढ़िया! आपकी मसाला मैगी पूरी हो गई। 'पूरा हुआ' दबाइए, मैं किताब बना दूँगा।",
      "Wonderful. Your masala Maggi is complete. Tap Finish and I'll make the book.",
      "wrap_up",
      800,
    );
  };

  /** Continue a draft: ask once for each thing still missing. */
  const resume = async () => {
    await wait(600);
    const open = ledger.ingredients.filter((i) => i.quantity.provenance === "missing");
    const dish = svaadLang === "en" ? ledger.dish.name.en || ledger.dish.name.hi : ledger.dish.name.hi || ledger.dish.name.en;
    if (!open.length) {
      await svaad(
        `वापस स्वागत है। ${dish} में कुछ और जोड़ना है? बताइए, मैं सुन रहा हूँ।`,
        `Welcome back. Anything to add to the ${dish}? I'm listening.`,
        "greet",
        500,
      );
      return;
    }
    await svaad(
      `वापस स्वागत है। ${dish} में बस ${open.length} चीज़ बाकी है।`,
      `Welcome back. Just ${open.length} thing${open.length > 1 ? "s" : ""} left in the ${dish}.`,
      "greet",
      500,
    );
    for (const i of open) {
      const answer = waitFor((m) => m.type === "text.input", 20000);
      answer.catch(() => undefined);
      await svaad(`${i.name.hi || i.name.en} कितना डालती हैं?`, `How much ${i.name.en || i.name.hi} do you use?`, "ask", 500);
      const said = await answer;
      const text = said && said.type === "text.input" ? said.text : null;
      if (text) {
        // Her words, as she said them. No amount is guessed from them.
        i.quantity = { ...i.quantity, text, provenance: "said" };
        for (const q of ledger.openQuestions) if (q.refId === i.id) q.status = "answered";
        update([`${i.name.en || i.name.hi} · ${text}`]);
        await svaad("ठीक है, लिख लिया।", "Got it, noted.", "acknowledge", 400);
      } else {
        await svaad("कोई बात नहीं, बाद में बता दीजिएगा।", "No problem, you can tell me later.", "acknowledge", 300);
      }
    }
  };

  const finish = () => {
    if (!ledger.openQuestions.some((q) => q.status === "open" || q.status === "asked") &&
      !ledger.ingredients.some((i) => i.quantity.provenance === "missing") &&
      ledger.steps.length > 0)
      ledger.status = "complete";
    ledger.version++;
    emit({ type: "session.ended", recipeId, ledger: structuredClone(ledger) });
  };

  const t0 = setTimeout(() => {
    emit({
      type: "session.ready",
      sessionId: "demo-" + uid(),
      recipeId,
      mode: "capture",
      ledger: structuredClone(ledger),
      providers: { stt: "demo", tts: opts.speak ? "browser" : "none", llm: MODEL },
      protocol: 1,
    });
    (opts.base ? resume() : fresh()).catch((e) => {
      if (!(e instanceof Cancelled)) emit({ type: "error", code: "internal", message: String(e), retryable: false });
    });
  }, 250 * speed);
  timers.add(t0);

  return {
    kind: "demo",
    gloss: (id) => glosses.get(id),
    audio() {
      /* The demo does not listen to the microphone. */
    },
    send(msg) {
      for (const w of [...waiters]) if (w.match(msg)) w.resolve(msg);
      if (msg.type === "client.interrupt") interrupt?.();
      if (msg.type === "session.end") {
        cancelled = true;
        interrupt?.();
        timers.forEach(clearTimeout);
        for (const w of [...waiters]) w.resolve(null);
        setTimeout(finish, 300 * speed);
      }
    },
    close() {
      closed = true;
      cancelled = true;
      interrupt?.();
      timers.forEach(clearTimeout);
      for (const w of [...waiters]) w.resolve(null);
    },
  };
}

export type { ServerMessage };
