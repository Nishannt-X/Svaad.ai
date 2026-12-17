// Debug helper: replay a conversation and show what Svaad asks and which questions it is still waiting on.
//   bun scripts/questions.ts '["<utterance>", ...]'
import { emptyLedger } from "@svaad/contracts";
import { CaptureBrain, sessionStartEvent } from "../src/brain/capture";
const b = new CaptureBrain(emptyLedger("x"));
await b.turn({ utterance: null, event: sessionStartEvent("hi") });
for (const u of JSON.parse(process.argv[2]!)) {
  const o = await b.turn({ utterance: u });
  console.log(`Cook: ${u}${o.failed ? ` [FAILED: ${o.failed}]` : ""}\n  Svaad: ${o.decision.say || "(silent)"}   [waiting: ${b.waiting.map((w) => `${w.about}:${w.ref}${w.reminded ? "*" : ""}`).join(", ") || "-"}]`);
}
console.log("ingredients:", b.ledger.ingredients.map((i) => `${i.name.en}=${i.quantity.amount ?? "?"}${i.quantity.unit ?? ""} [${i.quantity.provenance}]`).join(", "));
