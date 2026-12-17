// Debug helper: open a capture session (the model greets), then run each cook
// utterance through the capture brain and print what Svaad says and records.
//   bun scripts/one-turn.ts "<utterance>" ["<utterance>" ...]   (LANG=en for English)
import { emptyLedger } from "@svaad/contracts";
import { CaptureBrain, sessionStartEvent } from "../src/brain/capture";
import { config } from "../src/config";

const lang = (process.env.LANG_HINT ?? "hi") as "hi" | "en";
const brain = new CaptureBrain(emptyLedger("dbg"), { model: process.env.MODEL ?? config.turnModel, visionModel: config.visionModel });
const show = (who: string, o: Awaited<ReturnType<CaptureBrain["turn"]>>) =>
  console.log(`${who}${o.failed ? ` [failed: ${o.failed}]` : ""}\n  Svaad: ${o.decision.action === "silent" ? "(silent)" : o.decision.say}\n  ops: ${JSON.stringify(o.decision.ops)}`);
show("[session start]", await brain.turn({ utterance: null, event: sessionStartEvent(lang) }));
for (const u of process.argv.slice(2)) show(`Cook: ${u}`, await brain.turn({ utterance: u }));
console.log("ledger cook:", JSON.stringify(brain.ledger.cook), "dish:", JSON.stringify(brain.ledger.dish.name));
