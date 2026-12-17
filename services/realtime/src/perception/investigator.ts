/**
 * The investigator: a Strands Agents agent on Amazon Bedrock that turns the
 * cooking timeline into a recipe with evidence. It reads what was heard and
 * what was seen, notices where they disagree or where something is uncertain,
 * and chooses moments to look at again (a sharper frame at that exact second,
 * with a specific question). Each fact it records names its provenance and
 * the times it came from. Whatever it cannot settle becomes a question for the
 * cook, because only she can answer it.
 */
import { Agent, BedrockModel, tool } from "@strands-agents/sdk";
import { join } from "node:path";
import { z } from "zod";
import { config } from "../config";
import { streamJson } from "../llm/bedrock";
import type { Issue } from "./auditor";
import { frameAt, keyframes } from "./media";
import { describe, fmtTime, sortTimeline, type TimelineEvent } from "./timeline";
import { watch } from "./watcher";

const Evidence = z.object({ t: z.number(), source: z.enum(["heard", "seen", "looked"]), detail: z.string() });

export const Report = z.object({
  dish: z.object({ hi: z.string(), en: z.string() }),
  ingredients: z.array(
    z.object({
      hi: z.string(),
      en: z.string(),
      quantity: z.string().nullable(),
      provenance: z.enum(["said", "seen", "estimated", "missing"]),
      evidence: z.array(Evidence),
    }),
  ),
  steps: z.array(
    z.object({
      t: z.number(),
      hi: z.string(),
      en: z.string(),
      vessel: z.string().nullable(),
      heat: z.string().nullable(),
      duration: z.string().nullable(),
      cues: z.array(z.object({ text: z.string(), source: z.enum(["heard", "seen", "looked"]), t: z.number() })),
      photo_t: z.number().nullable(),
      evidence: z.array(Evidence),
    }),
  ),
  mismatches: z.array(z.object({ t: z.number(), heard: z.string(), seen: z.string(), resolution: z.string() })),
  doubts: z.array(z.object({ t: z.number().nullable(), question_hi: z.string(), question_en: z.string(), why: z.string() })),
});
export type Report = z.infer<typeof Report>;

export const INVESTIGATOR_PROMPT = `You are the investigator for Svaad, an app that learns Indian home cooks' recipes by listening and watching. You receive a TIMELINE of one cooking session: HEARD lines are speech-to-text of what the cook said (it can mishear words), SEEN lines are what a vision model reported for changed camera frames (it can misidentify things), each with its time.

Your job: build the recipe a stranger could cook from, where every fact has evidence, and find what is still unknown.

How to work:
1. Read the whole timeline.
2. Find conflicts and doubts: speech says one thing and the camera another (an ingredient name, an amount, a vessel); an ingredient seen but never named; an amount said vaguely ("thoda sa", "taste ke according") that the camera might show; an ingredient that seems unlikely for this dish (often a mishearing); a step where the doneness cue is unclear.
3. If a fast stretch was sampled too thinly (a tadka, spices going in one after another, a colour change), call watch_closely on that window (at most 40 s, up to 3 windows) to see it frame by frame.
   For the doubts that a picture could settle, call look_again with the exact second and one precise question ("Is this whole black urad or green moong?", "How many spoons of butter are added?"). Choose moments carefully; each look costs time. Up to 12 looks.
4. Decide. Rules for provenance:
   - "said": the cook stated the amount (keep her words, e.g. "एक कटोरी").
   - "seen": the amount is visible on camera (say "approx." and what was seen).
   - "estimated": only a vague amount exists ("taste ke according", "thoda sa"); keep her words.
   - "missing": nobody said it and it was not visible.
   Never invent an amount, a heat level or a duration. Cooking times and whistles count only when said or shown.
5. Record every mismatch you found and how you resolved it (e.g. heard "साबूदाना", seen whole urad, resolved: STT mishearing).
6. Whatever you still cannot settle becomes a doubt: a short polite question for the cook, in Hindi and English.
7. Evidence times must be the exact times of the timeline events you rely on. Use visual cues that were SEEN (shimmering oil, spluttering seeds, golden garlic, thick dal) on the matching steps, with source "seen". Only ask the cook what the timeline cannot answer.
8. Call submit_report exactly once with the full report. Steps in cooking order, each with the time it starts, the vessel, heat, duration, the sensory cues (her words or what was seen) and the best moment for a photo (photo_t). Bilingual text: "hi" natural Devanagari Hindi, "en" simple English.`;

export interface InvestigateInput {
  video: string;
  timeline: TimelineEvent[];
  outDir: string;
  model?: string;
  maxLooks?: number;
  timeoutMs?: number;
  /** Revision round: the previous report and the auditor's issues to fix. */
  previous?: Report | null;
  issues?: Issue[];
  /** Called with frames the investigator chose to watch closely (Loop A), so the workflow keeps them on the timeline. */
  onNewEvents?: (events: TimelineEvent[]) => void;
}

export interface InvestigateResult {
  report: Report | null;
  looks: { t: number; question: string; answer: string; frame: string }[];
  closeWatches: { from: number; to: number; frames: number }[];
  summary: string;
  ms: number;
}

export async function investigate(input: InvestigateInput): Promise<InvestigateResult> {
  const t0 = performance.now();
  const looks: InvestigateResult["looks"] = [];
  const maxLooks = input.maxLooks ?? 12;
  let report: Report | null = null;
  let lookCount = 0;
  const round = input.previous ? 2 : 1;
  const timeline = [...input.timeline];
  const end = timeline.at(-1)?.t ?? 0;
  const closeWatches: InvestigateResult["closeWatches"] = [];

  const watchClosely = tool({
    name: "watch_closely",
    description: "Re-watch a short stretch of the session frame by frame (about one frame per second) and get what each frame shows. Use for fast or subtle moments the timeline sampled too thinly.",
    inputSchema: z.object({ from: z.number().describe("Start, seconds"), to: z.number().describe("End, seconds (at most 40 s after start)") }),
    callback: async ({ from, to }) => {
      if (closeWatches.length >= 3) return "Close-watch limit reached (3 windows).";
      const a = Math.max(0, from);
      const b = Math.min(end, a + 40, Math.max(to, a + 4));
      const dir = join(input.outDir, "frames", `close_r${round}_${a.toFixed(0)}-${b.toFixed(0)}`);
      const frames = (await keyframes(input.video, dir, { start: a, end: b, threshold: 0.02, maxGapSec: 1, width: 640 })).filter((f) => f.t >= a && f.t <= b);
      const seen = await watch(frames, { concurrency: 6 });
      closeWatches.push({ from: a, to: b, frames: seen.length });
      timeline.push(...seen);
      input.onNewEvents?.(seen);
      return `Watched ${fmtTime(a)}-${fmtTime(b)} closely (${seen.length} frames):\n${seen.map(describe).join("\n")}`;
    },
  });

  const lookAgain = tool({
    name: "look_again",
    description: "Grab a sharper camera frame at an exact second of the session and ask the vision model one precise question about it.",
    inputSchema: z.object({
      t: z.number().describe("Seconds from the start of the session"),
      question: z.string().describe("One precise question about what is visible"),
    }),
    callback: async ({ t, question }) => {
      if (lookCount >= maxLooks) return `Look limit reached (${maxLooks}). Decide with what you have.`;
      const at = Math.max(0, Math.min(t, end));
      const n = ++lookCount;
      const file = await frameAt(input.video, at, join(input.outDir, "frames", `look_r${round}_${String(n).padStart(2, "0")}_${at.toFixed(1)}s.jpg`));
      const res = await streamJson({
        modelId: config.visionModel,
        system: "You are a careful witness looking at one frame of an Indian home-cooking video. Answer the question from what is visible only. If it cannot be told from the image, say so. Reply as JSON: {\"answer\": string, \"confidence\": number}",
        user: question,
        images: [new Uint8Array(await Bun.file(file).arrayBuffer())],
        maxTokens: 300,
        temperature: 0.1,
        timeoutMs: 45000,
      });
      const j = res.json as { answer?: string; confidence?: number } | null;
      const answer = `${j?.answer ?? "no answer"} (confidence ${j?.confidence ?? "?"})`;
      looks.push({ t: at, question, answer, frame: file });
      timeline.push({ kind: "looked", t: at, frame: file, question, answer });
      input.onNewEvents?.([{ kind: "looked", t: at, frame: file, question, answer }]);
      return `At ${fmtTime(at)}: ${answer}`;
    },
  });

  const submit = tool({
    name: "submit_report",
    description: "Submit the final recipe report (once). Returns validation errors if the report is malformed, so you can fix and resubmit.",
    inputSchema: z.object({ report: z.record(z.string(), z.any()) }),
    callback: ({ report: raw }) => {
      const parsed = Report.safeParse(raw);
      if (!parsed.success) return `Invalid report: ${parsed.error.issues.slice(0, 8).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`;
      report = parsed.data;
      return "Report accepted.";
    },
  });

  const agent = new Agent({
    model: new BedrockModel({ region: config.bedrockRegion, modelId: input.model ?? config.scribeModel, maxTokens: 12000, temperature: 0.2 }),
    systemPrompt: INVESTIGATOR_PROMPT,
    tools: [watchClosely, lookAgain, submit],
    printer: false,
  });

  const base = `TIMELINE (${timeline.length} events, ${fmtTime(end)} long):\n${sortTimeline(timeline).map(describe).join("\n")}`;
  const prompt = input.previous
    ? `${base}\n\nYOUR PREVIOUS REPORT:\n${JSON.stringify(input.previous)}\n\nTHE AUDITOR FOUND THESE PROBLEMS (fix every one; look again or watch closely where needed):\n${(input.issues ?? []).map((i, n) => `${n + 1}. [${i.kind}] ${i.where}: ${i.problem} FIX: ${i.fix}`).join("\n")}\n\nSubmit the corrected full report with submit_report.`
    : `${base}\n\nInvestigate, watch closely and look again where it matters, then call submit_report.`;
  const timeout = new Promise<string>((r) => setTimeout(() => r("timed out"), input.timeoutMs ?? 600000));
  const summary = await Promise.race([agent.invoke(prompt).then(String), timeout]).catch((e) => `error: ${String(e).slice(0, 300)}`);
  return { report, looks, closeWatches, summary, ms: performance.now() - t0 };
}
