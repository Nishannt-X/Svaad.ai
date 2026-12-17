// Sends one camera frame through the capture brain (vision turn) and prints the decision.
import { emptyLedger } from "@svaad/contracts";
import { CaptureBrain } from "../src/brain/capture";
import { applyOps } from "../src/brain/ledger-ops";
const [img, model = "us.amazon.nova-2-lite-v1:0"] = process.argv.slice(2);
let l = applyOps(emptyLedger("v"), [
  { op: "cook", mode: "anonymous", name: null, address_as: "aap" },
  { op: "dish", hi: "दाल तड़का", en: "Dal tadka", region: null, category: "dal", diet: "veg" },
  { op: "step", ref: null, hi: "दाल में तड़का डालें", en: "Pour the tadka over the dal", heat: null, cues: [] },
] as any).ledger;
const b = new CaptureBrain(l, { model, visionModel: model });
b.history.push({ who: "cook", text: "देखो, ऐसा दिखना चाहिए तड़का लगाने के बाद" }, { who: "svaad", text: "जी, एक बार कैमरे में दिखा दीजिए?" });
b.cameraPending = "see how the dal looks after tadka";
const o = await b.turn({ images: [new Uint8Array(await Bun.file(img!).arrayBuffer())] });
console.log(model, Math.round(o.timings.totalMs), "ms", o.failed ?? "");
console.log(JSON.stringify({ say: o.decision.say, heard: o.decision.heard, photo: o.decision.photo, ops: o.ops }, null, 1));
