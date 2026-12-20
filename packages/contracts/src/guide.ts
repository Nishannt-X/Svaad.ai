import type { Bilingual, Lang, RecipeLedger, Step } from "./ledger";
import { nutritionOfLedger, summarize } from "./health";

export type GuideReply = { say: string; seconds?: number; camera?: string; end?: boolean };
export type GuideCommand = "yes" | "no" | "next" | "previous" | "repeat" | "photo" | "nutrition";

/** Recognizes an explicit spoken request to switch Cook Along's language. */
export function guideLangCommand(text: string): Lang | undefined {
  const t = text
    .trim()
    .toLowerCase()
    .replace(/[.!।,?]+$/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (!t) return undefined;
  const lead = "(?:please |can you |could you |ab |abhi )?(?:(?:switch|change|talk|speak|explain|tell(?: me)?|say(?: it)?|repeat(?: it)?|guide(?: me)?|reply|respond|continue)(?: to| in)? |in )?";
  const tail = "(?: please| now)?";
  const hiTail = "(?: mein| me| में)?(?: (?:batao|bataiye|bolo|boliye|samjhao|samjhaiye|baat karo|baat kijiye|padho|बताओ|बताइए|बोलो|बोलिए|समझाओ|समझाइए|बात करो|बात कीजिए|सिखाओ|सिखाइए))?(?: please| ji| जी)?";
  if (new RegExp(`^${lead}(?:hinglish|mix of hindi and english|both hindi and english|हिंग्लिश)(?:${tail}|${hiTail})$`, "iu").test(t))
    return "hinglish";
  if (new RegExp(`^${lead}(?:english|angrezi|angreji|इंग्लिश|अंग्रेज़ी|अंग्रेजी)(?:${tail}|${hiTail})$`, "iu").test(t))
    return "en";
  if (new RegExp(`^${lead}(?:hindi|हिन्दी|हिंदी)(?:${tail}|${hiTail})$`, "iu").test(t))
    return "hi";
  return undefined;
}

export function guideLangSwitched(lang: Lang): string {
  if (lang === "hi") return "ठीक है, अब हम हिन्दी में बात करेंगे।";
  if (lang === "en") return "Sure, we'll continue in English.";
  return "Theek hai, ab hum Hinglish mein baat karenge.";
}

export function guideCommand(text: string): GuideCommand | undefined {
  const t = text
    .trim()
    .toLowerCase()
    .replace(/[.!।,]+$/u, "")
    .replace(/,?\s+/gu, " ")
    .trim();
  if (
    /^(yes|yes i started|yes i have started|yeah|yep|yes please|done|ready|started|i('ve| have)? (started|done it)|start( the)? timer|ji|haan?|han|haan ji|ho gaya|ho gayi|kar diya|kar liya|start kar diya|haan start kar diya|जी|जी हाँ|हाँ|हां|हाँ जी|हाँ शुरू कर दिया|हां शुरू कर दिया|हाँ हो गया|हां हो गया|हो गया|कर दिया|शुरू कर दिया|बताइए)$/.test(
      t,
    )
  )
    return "yes";
  if (/^(no|no thanks|not yet|wait|nahi|abhi nahi|ruko|नहीं|अभी नहीं|रुकिए)$/.test(t)) return "no";
  if (/^(next( step)?|aage|आगे|अगला कदम|आगे बढ़ें)$/.test(t)) return "next";
  if (/^(back|previous( step)?|go back|pichla|पीछे|पिछला)$/.test(t)) return "previous";
  if (/^(repeat( that)?|again|dobara|phir se|दोबारा|फिर से)$/.test(t)) return "repeat";
  if (/^(photo|camera|show|show you|check this|open camera|let me show you|can i show you|कैमरा खोलो|दिखाऊँ|कैमरा|फ़ोटो|फोटो)$/.test(t))
    return "photo";
  if (/^(nutrition|nutrition facts|पोषण)$/.test(t)) return "nutrition";
}

/** A mic can pick up a fragment of the guide, especially on speakerphone.
 * Only match consecutive words, so shared ingredient names don't hide questions. */
export function ignoreGuideTranscript(text: string, playback?: string | null): boolean {
  const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
  const words = normalize(text);
  if (!words || /^(noise|cough|music|silence|inaudible|background noise)$/u.test(words)) return true;
  if (!playback || guideCommand(text) || guideLangCommand(text)) return false;
  return words.split(" ").length >= 3 && (" " + normalize(playback) + " ").includes(" " + words + " ");
}

export function stepDuration(s: Step) {
  const raw = s.durationText?.trim().replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966));
  // Only unambiguous intervals. A range or "until golden" needs the cook's judgement.
  const match = raw?.match(/^(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|सेकंड|minutes?|mins?|m|मिनट|hours?|hrs?|h|घंटे|घंटा)$/i);
  const scale = match && /^(h|घ)/i.test(match[2]!) ? 3600 : match && /^(m|म)/i.test(match[2]!) ? 60 : 1;
  const seconds = s.durationSec ?? (match ? Number(match[1]) * scale : raw ? null : s.timedSec);
  return seconds && seconds > 0 && seconds <= 86400 ? Math.max(1, Math.round(seconds)) : null;
}

/** One owner for the meaning of “yes”, shared by the service and offline guide. */
export class GuideFlow {
  index = 0;
  readonly clocks = new Map<string, "running" | "elapsed">();
  offering = false;
  private offered = false;
  // A recipe step can contain several separate things the learner must do.
  private part = 0;
  private confirmed = new Map<string, string[]>();
  private completed = new Set<string>();
  private checked = new Set<string>();
  constructor(
    readonly ledger: RecipeLedger,
    public lang: Lang = "hinglish",
    readonly vision = true,
  ) {}
  get step() {
    return this.ledger.steps[this.index]!;
  }
  private t(en: string, hi: string, hinglish?: string) {
    if (this.lang === "hi") return hi;
    if (this.lang === "hinglish") return hinglish ?? en;
    return en;
  }
  private pick = (b: Bilingual) => (this.lang === "hi" ? b.hi || b.en : b.en || b.hi);
  private get cue() {
    return this.step.sensoryCues.map(this.pick).join(", ");
  }

  begin(name = "", index = 0): GuideReply {
    const who = name && !/@|^svaad cook$|^aap$/i.test(name) ? " " + name.trim().slice(0, 48) : "";
    const dish = this.pick(this.ledger.dish.name) || this.t("this recipe", "यह रेसिपी", "ye recipe");
    const first = this.goto(index);
    first.say =
      this.t(
        `Hi${who}, nice to meet you! I'll guide you through ${dish}.`,
        `नमस्ते${who}, आपसे मिलकर अच्छा लगा! आज हम साथ में ${dish} बनाएँगे।`,
        `Hi${who}, aapse milkar accha laga! Aaj hum saath mein ${dish} banayenge.`,
      ) +
      " " +
      first.say;
    return first;
  }

  goto(index: number): GuideReply {
    this.index = Math.max(0, Math.min(index, this.ledger.steps.length - 1));
    this.part = Math.min(this.confirmed.get(this.step.id)?.length ?? 0, this.actions.length - 1);
    this.offering = false;
    return this.teach();
  }

  private get actions() {
    const text = this.pick(this.step.action).trim();
    // Split instructions only at action boundaries, never between ingredients.
    const parts = text
      .replace(/(धो|छान|काट|मिला|भून|पीस)कर\s+/g, "$1 लें। ")
      .split(
        /(?<=[.!।])\s+|,?\s+(?:and then|then|and)\s+(?=(?:add|cook|put|fry|pour|heat|mix|bake|stir|cover|rinse|simmer|drain|transfer|bring|boil)\b)|\s+फिर\s+/i,
      )
      .map((t) => t.replace(/[.।]+$/, "").trim())
      .filter(Boolean);
    return parts.length ? parts : [text];
  }

  get progress() {
    const parts = this.actions;
    return {
      completedSteps: [...this.completed],
      confirmedActions: Object.fromEntries(this.confirmed),
      currentAction: parts[Math.min(this.part, parts.length - 1)],
      remainingActions: parts.slice(this.part + 1),
      timers: Object.fromEntries(this.clocks),
      awaitingNutrition: this.offering,
    };
  }

  private teach(): GuideReply {
    if (this.offering) return { say: this.offer() };
    const s = this.step;
    const action = this.progress.currentAction || this.t("Check this step", "ये कदम देखें", "Ye step dekhiye");
    const line = action[0]!.toUpperCase() + action.slice(1);
    if (this.progress.remainingActions.length)
      return { say: line + this.t(". Tell me when that's done.", "। हो जाए तो बताइए।", ". Ho jaaye toh bataiye.") };
    if (this.clocks.get(s.id) === "running")
      return { say: this.cue || this.t("Your timer is running.", "टाइमर चल रहा है।", "Aapka timer chal raha hai.") };
    if (this.clocks.get(s.id) === "elapsed") return this.check(this.cue);
    const seconds = stepDuration(s);
    if (seconds) {
      const time =
        seconds % 60
          ? this.t(seconds + " seconds", seconds + " सेकंड", seconds + " seconds")
          : this.t(seconds / 60 + " minutes", seconds / 60 + " मिनट", seconds / 60 + " minutes");
      const heat =
        s.heat && s.heat !== "off" && !/heat|flame|आँच/i.test(line)
          ? this.t(
              " on " + s.heat + " heat",
              " " + { low: "धीमी", medium: "मध्यम", high: "तेज़" }[s.heat] + " आँच पर",
              " " + s.heat + " flame par",
            )
          : "";
      return {
        say:
          line +
          heat +
          this.t(
            `. Started? I'll time ${time}.`,
            `। शुरू कर दिया? मैं ${time} का टाइमर लगाऊँगी।`,
            `. Start kar diya? Main ${time} ka timer laga deti hoon.`,
          ),
      };
    }
    return { say: line + this.t(". Let me know when you're done.", "। हो जाए तो बताइए।", ". Ho jaaye toh bataiye.") };
  }

  markPhoto() {
    this.checked.add(this.step.id);
  }

  private check(prefix: string): GuideReply {
    const s = this.step;
    const visual =
      s.photos.length ||
      /gold|brown|colo[u]?r|bubbl|thick|soft peaks|separat|crisp|foam|rise|translucent|smooth|boil|सुनहर|भूर|रंग|गाढ़|उबाल|झाग|बुलबुल|छोड़/i.test(
        this.cue + " " + this.pick(s.action),
      );
    const prompt = this.t(
      "When you're ready, take a photo so I can check it, or skip.",
      "तैयार होने पर फ़ोटो खींचें ताकि मैं देख सकूँ, या इसे छोड़ दें।",
      "Ready hone par ek photo click kar lijiye, main check kar lungi, ya skip kar sakte hain.",
    );
    const camera = this.vision && visual && !this.checked.has(s.id) ? prompt : undefined;
    if (camera) this.checked.add(s.id);
    return {
      say:
        prefix +
        " " +
        (camera ||
          this.t(
            "Done with this step? Say yes when ready.",
            "ये कदम हो गया? तैयार हों तो हाँ कहें।",
            "Ye step ho gaya? Ready hon toh haan boliye.",
          )),
      camera,
    };
  }

  elapsed(id: string): GuideReply {
    this.clocks.set(id, "elapsed");
    const n = this.ledger.steps.findIndex((s) => s.id === id) + 1;
    const say = this.t(`Step ${n} timer finished.`, `कदम ${n} का टाइमर पूरा हुआ।`, `Step ${n} ka timer complete ho gaya.`);
    if (this.step.id !== id) return { say };
    this.offering = false;
    return this.check(say + " " + this.cue);
  }

  cancel(id: string) {
    this.clocks.delete(id);
    if (this.step.id === id) this.offering = false;
  }

  private offer() {
    return this.t(
      "While we wait, would you like to hear the nutrition estimate?",
      "इंतज़ार करते हुए, क्या आप पोषण का अनुमान सुनना चाहेंगे?",
      "Wait karte waqt, kya main aapko iska nutrition estimate bataun?",
    );
  }

  nutrition(): string {
    const n = nutritionOfLedger(this.ledger);
    const summary = summarize(n);
    if (!summary)
      return this.t(
        "There isn't enough ingredient information for a reliable estimate.",
        "पोषण का अनुमान लगाने के लिए सामग्री की जानकारी अधूरी है।",
        "Nutrition estimate ke liye ingredient info abhi incomplete hai.",
      );
    const v = summary.perServing ? n.perServing : n.whole;
    const range = ({ lo, hi }: typeof v.kcal) =>
      Math.round(lo) === Math.round(hi) ? String(Math.round(lo)) : Math.round(lo) + this.t(" to ", " से ", " se ") + Math.round(hi);
    return this.t(
      `Estimated ${summary.perServing ? "per serving" : "for the whole dish"} from known amounts: ${range(v.kcal)} calories, ${range(v.protein)} grams protein, ${range(v.carbs)} grams carbs, ${range(v.fat)} grams fat and ${range(v.fibre)} grams fibre.`,
      `ज्ञात मात्रा के हिसाब से ${summary.perServing ? "एक हिस्से" : "पूरे व्यंजन"} में लगभग ${range(v.kcal)} कैलोरी, ${range(v.protein)} ग्राम प्रोटीन, ${range(v.carbs)} ग्राम कार्बोहाइड्रेट, ${range(v.fat)} ग्राम वसा और ${range(v.fibre)} ग्राम फ़ाइबर है।`,
      `Known amounts ke hisaab se ${summary.perServing ? "ek serving" : "poori dish"} mein lagbhag ${range(v.kcal)} calories, ${range(v.protein)} g protein, ${range(v.carbs)} g carbs, ${range(v.fat)} g fat aur ${range(v.fibre)} g fibre hai.`,
    );
  }

  respond(cmd: GuideCommand): GuideReply {
    const s = this.step;
    if (cmd === "repeat") return this.teach();
    if (cmd === "previous") return this.goto(this.index - 1);
    if (cmd === "photo") {
      if (!this.vision)
        return {
          say:
            this.t(
              "Sign in for photo checks. ",
              "फ़ोटो जाँचने के लिए लॉग इन करें। ",
              "Photo check ke liye sign in kijiye. ",
            ) + this.cue,
        };
      this.markPhoto();
      const say = this.t(
        "Take a photo of this step so I can check it.",
        "इस कदम की फ़ोटो खींचें ताकि मैं देख सकूँ।",
        "Is step ki ek photo click kijiye, main dekh leti hoon.",
      );
      return { say, camera: say };
    }
    if (cmd === "nutrition" || (this.offering && cmd === "yes")) {
      this.offering = false;
      return { say: this.nutrition() };
    }
    if (cmd === "no") {
      this.offering = false;
      return { say: this.t("Okay, take your time.", "ठीक है, आराम से कीजिए।", "Okay, aaraam se kijiye.") };
    }
    if (cmd === "yes" && this.progress.remainingActions.length) {
      this.part++;
      this.confirmed.set(s.id, this.actions.slice(0, this.part));
      return this.teach();
    }
    const seconds = stepDuration(s);
    if (cmd === "yes" && seconds && !this.clocks.has(s.id)) {
      this.confirmed.set(s.id, this.actions);
      this.clocks.set(s.id, "running");
      this.offering = seconds >= 300 && !this.offered;
      this.offered ||= this.offering;
      const cue = this.cue
        ? this.t(" Watch for ", " ध्यान रखें, ", " Dhyan rakhein, ") + this.cue + this.t(".", "।", ".")
        : "";
      return {
        seconds,
        say:
          this.t("Timer started.", "टाइमर शुरू हो गया।", "Timer start ho gaya.") +
          cue +
          (this.offering ? " " + this.offer() : ""),
      };
    }
    if (this.clocks.get(s.id) === "running" && (cmd === "yes" || this.index === this.ledger.steps.length - 1))
      return {
        say: this.t(
          "The timer is still active. Wait for the chime or cancel it.",
          "टाइमर चालू है। घंटी का इंतज़ार करें या टाइमर हटाएँ।",
          "Timer abhi chal raha hai. Chime ka wait kijiye ya cancel kar dijiye.",
        ),
      };
    if (cmd === "yes" && !seconds && !this.checked.has(s.id)) {
      const check = this.check(this.cue);
      if (check.camera) return check;
    }
    if (cmd === "yes") {
      this.completed.add(s.id);
      this.confirmed.set(s.id, this.actions);
    }
    if (this.index + 1 < this.ledger.steps.length) return this.goto(this.index + 1);
    if ([...this.clocks.values()].includes("running"))
      return {
        say: this.t("Check the remaining timers first.", "पहले बाकी टाइमर देख लें।", "Pehle baaki timers check kar lijiye."),
      };
    return {
      say: this.t(
        "Well done! You've finished the recipe.",
        "बहुत बढ़िया! आपने रेसिपी पूरी कर ली।",
        "Bahut badhiya! Aapne poori recipe complete kar li.",
      ),
      end: true,
    };
  }
}
