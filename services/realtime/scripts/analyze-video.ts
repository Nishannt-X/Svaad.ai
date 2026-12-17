/**
 * Runs Svaad's understanding workflow (src/perception/workflow.ts) on a
 * recorded cooking video: hearing and watching in parallel, then the
 * investigator and auditor loop. Finished nodes are cached in the output
 * folder, so a rerun skips them. Recordings and outputs never go into git.
 *
 *   bun scripts/analyze-video.ts <video> <outDir> [--rounds=3]
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { describe } from "../src/perception/timeline";
import { runWorkflow } from "../src/perception/workflow";
import { pickStt } from "../src/voice";

const [video, outDir] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!video || !outDir) {
  console.error("usage: bun scripts/analyze-video.ts <video> <outDir> [--rounds=3]");
  process.exit(1);
}
const rounds = Number(process.argv.find((a) => a.startsWith("--rounds="))?.split("=")[1] ?? 3);
await mkdir(outDir, { recursive: true });
const stt = pickStt();
if (!stt) throw new Error("no speech-to-text provider (set GNANI_API_KEY)");

const cache = async <T>(name: string, make: () => Promise<T>): Promise<T> => {
  const file = Bun.file(join(outDir!, name));
  if (await file.exists()) return (await file.json()) as T;
  const value = await make();
  await Bun.write(file, JSON.stringify(value, null, 2));
  return value;
};

const result = await runWorkflow({ video, outDir, stt, maxRounds: rounds, cache, log: (l) => console.log(l) });
await Bun.write(join(outDir, "workflow.json"), JSON.stringify(result, null, 2));
await Bun.write(join(outDir, "timeline.txt"), result.timeline.map(describe).join("\n"));
console.log(`\npassed: ${result.passed} after ${result.rounds} round(s); issues per round: ${result.issuesByRound.map((r) => r.length).join(" → ")}`);
console.log(`output: ${join(outDir, "workflow.json")}`);
