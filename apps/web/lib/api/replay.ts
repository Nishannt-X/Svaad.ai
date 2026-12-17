import {
  Ingredient,
  Step,
  type RecipeLedger,
  type ServerMessage,
} from "@svaad/contracts";
export const dialogue = [
  [
    "What would you like to teach today? What should I call you?",
    "आज क्या सिखाएँगी? आपको किस नाम से बुलाऊँ?",
  ],
  [
    "I'd rather skip my name. I'll teach you Maggi.",
    "नाम रहने दो। मैगी बनाना सिखाऊँगी।",
  ],
  [
    "Of course. Let's start with your Maggi. What goes in first?",
    "बिलकुल। आपकी मैगी से शुरू करते हैं। पहले क्या डालें?",
  ],
  [
    "One packet, and this much oil for the tadka.",
    "Ek packet Maggi. Tadka ke liye bas itna tel.",
  ],
  [
    "When you say this much, about how many spoons?",
    "इतना यानी करीब कितने चम्मच?",
  ],
  [
    "About a small spoon. Now watch the cumin.",
    "एक छोटी चम्मच के आस-पास। अब जीरा देखो।",
  ],
  [
    "Could you show me the colour of the tadka?",
    "एक बारी कैमरे में दिखा दीजिए, तड़के का रंग कैसा है?",
  ],
  [
    "Once it smells toasted, add water and noodles. Stir until tender.",
    "खुशबू आते ही पानी और मैगी डालो। नरम होने तक चलाओ।",
  ],
] as const;
export function replay(
  l: RecipeLedger,
  later: (ms: number, fn: () => void) => void,
  emit: (e: ServerMessage) => void,
  update: () => void,
  lang: "hi" | "en",
) {
  dialogue.forEach(([en, hi], i) =>
    later([500, 3300, 6500, 9500, 12500, 15500, 18500, 26000][i], () => {
      if (i % 2 === 0)
        emit({
          type: "agent.say",
          utteranceId: "assistant-" + i,
          text: lang === "hi" ? hi : en,
          intent: "ask",
          lang,
        });
      else
        emit({
          type: "stt.final",
          utteranceId: "cook-" + i,
          text: hi,
          lang: "hinglish",
        });
      if (i === 1) {
        l.cook.mode = "anonymous";
        l.dish.name = { en: "Tadka Maggi", hi: "तड़का मैगी" };
        update();
      }
      if (i === 3) {
        l.ingredients = [
          Ingredient.parse({
            id: "noodles",
            name: { en: "Maggi noodles", hi: "मैगी" },
            quantity: {
              amount: 1,
              unit: "packet",
              text: "1 packet · १ पैकेट",
              provenance: "said",
            },
          }),
          Ingredient.parse({
            id: "oil",
            name: { en: "Oil", hi: "तेल" },
            quantity: { provenance: "missing" },
          }),
        ];
        update();
        later(1400, () => emit({ type: "agent.state", state: "thinking" }));
      }
      if (i === 5) {
        l.ingredients[1].quantity = {
          amount: null,
          unit: null,
          text: "About a teaspoon · करीब एक छोटी चम्मच",
          provenance: "estimated",
          note: null,
        };
        l.steps = [
          Step.parse({
            id: "tadka",
            order: 1,
            action: {
              en: "Warm oil and toast the cumin.",
              hi: "तेल गरम करके जीरा भूनें।",
            },
            sensoryCues: [
              { en: "Wait for a nutty aroma.", hi: "जीरे की खुशबू आने दें।" },
            ],
          }),
        ];
        update();
      }
      if (i === 6)
        emit({
          type: "agent.request_camera",
          requestId: "demo-tadka",
          reason: "Colour of the cumin",
          prompt: hi,
          stepId: "tadka",
        });
      if (i === 7) {
        l.steps.push(
          Step.parse({
            id: "simmer",
            order: 2,
            action: { en, hi },
            tips: [
              {
                en: "Stir to loosen the noodles.",
                hi: "मैगी को अलग करने के लिए चलाएँ।",
              },
            ],
          }),
        );
        update();
      }
    }),
  );
}
