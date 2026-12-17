// Debug helper: run one cook utterance through the capture brain and print the raw decision.
import { emptyLedger } from "@svaad/contracts";
import { buildTurnPrompt, CAPTURE_SYSTEM_PROMPT } from "../src/brain/prompt";
import { streamJson } from "../src/llm/bedrock";
import { greeting } from "../src/brain/capture";
const [utt, model = "us.amazon.nova-2-lite-v1:0", lang = "en"] = process.argv.slice(2);
const ledger = emptyLedger("dbg");
const g = greeting(lang as any, ledger);
const user = buildTurnPrompt({ ledger, history: [{ who: "svaad", text: g.text }], asked: [{ about: "name", ref: null, count: 1 }, { about: "dish", ref: null, count: 1 }], utterance: utt! });
const r = await streamJson({ modelId: model, system: CAPTURE_SYSTEM_PROMPT, user });
console.log(r.raw, "\n", r.sayMs, r.totalMs);
