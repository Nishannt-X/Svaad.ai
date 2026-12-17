// Debug helper: open a capture session (the model greets), then run each cook
// utterance through the capture brain and print what Svaad says and records.
//   bun scripts/one-turn.ts "<utterance>" ["<utterance>" ...]   (LANG=en for English)
import { emptyLedger } from "@svaad/contracts";
import { CaptureBrain, sessionStartEvent } from "../src/brain/capture";
import { config } from "../src/config";

const lang = (process.env.LANG_HINT ?? "hi") as "hi" | "en";
const brain = new CaptureBrain(emptyLedger("dbg"), { model: process.env.MODEL ?? config.turnModel, visionModel: config.visionModel });
if (process.env.CAMERA) brain.cameraOn = process.env.CAMERA === "on";
const show = (who: string, o: Awaited<ReturnType<CaptureBrain["turn"]>>) =>
  console.log(
    `${who}${o.failed ? ` [failed: ${o.failed}]` : ""}\n  Svaad: ${o.decision.action === "silent" ? "(silent)" : o.decision.say}\n  ops: ${JSON.stringify(o.decision.ops)}` +
      (o.decision.photo ? `\n  photo: ${JSON.stringify(o.decision.photo)}` : "") +
      (o.decision.camera ? `\n  camera: ${JSON.stringify(o.decision.camera)}` : ""),
  );
show("[session start]", await brain.turn({ utterance: null, event: sessionStartEvent(lang) }));
// "QUIET" stands for a pause while the food cooks (as the live session sends it).
const quiet = "QUIET MOMENT: nobody has spoken for 25 s; the food is probably cooking. This is the time for your open doubts: ask the single most important one now, short and polite. If a question is WAITING FOR ANSWER, ask it again in other words. If nothing important is open, stay silent.";
for (const u of process.argv.slice(2))
  show(u === "QUIET" ? "[quiet 25 s]" : `Cook: ${u}`, await brain.turn(u === "QUIET" ? { utterance: null, event: quiet } : { utterance: u }));
for (const st of brain.ledger.steps)
  console.log(`step ${st.order}: ${st.action.en} | cues ${st.sensoryCues.map((c) => c.en).join("; ")} | started ${st.startedAt ?? "-"} | timed ${st.timedSec ?? "-"}s`);
console.log("ledger cook:", JSON.stringify(brain.ledger.cook), "dish:", JSON.stringify(brain.ledger.dish.name));
