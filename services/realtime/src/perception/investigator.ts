/**
 * The investigator: a Strands Agents agent on Amazon Bedrock that turns the
 * cooking timeline into a recipe with evidence. It reads what was heard and
 * what was seen, notices where they disagree or where something is uncertain,
 * and chooses moments to look at again (a sharper frame at that exact second,
 * with a specific question). Each fact it records names its provenance and
 * the times it came from. Whatever it cannot settle is recorded as a doubt:
 * questions only happen live, so nobody asks the cook afterwards.
 */
import { Agent, BedrockModel, tool } from "@strands-agents/sdk";
import { z } from "zod";
import { config } from "../config";
import { streamJson } from "../llm/bedrock";
import type { Issue } from "./auditor";
import { videoFrames, type FrameSource } from "./frames";
import { parseTime, ruleErrors } from "./rules";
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
      cues: z.array(z.object({ hi: z.string(), en: z.string(), source: z.enum(["heard", "seen", "looked"]), t: z.number() })),
      photo_t: z.number().nullable(),
      evidence: z.array(Evidence),
    }),
  ),
  mismatches: z.array(
    z.object({
      t: z.number(),
      kind: z.enum(["identity", "amount", "other"]),
      heard: z.string(),
      seen: z.string(),
      resolution: z.string(),
      settled_by: z.object({ how: z.enum(["look", "doubt", "speech", "context"]), t: z.number().nullable().optional() }),
    }),
  ),
  doubts: z.array(z.object({ t: z.number().nullable(), question_hi: z.string(), question_en: z.string(), why: z.string() })),
});
export type Report = z.infer<typeof Report>;

export const INVESTIGATOR_PROMPT = `You are the investigator for Svaad, an app that learns Indian home cooks' recipes by listening and watching. You receive a TIMELINE of one cooking session: HEARD lines are speech-to-text of what the cook said (it can mishear words), SEEN lines are what a vision model reported for changed camera frames (it can misidentify things), each with its time.

Your job: build the recipe a stranger could cook from, where every fact has evidence, and find what is still unknown.

How to work:
1. Read the whole timeline.
2. Find conflicts and doubts: speech says one thing and the camera another (an ingredient name, an amount, a vessel); an ingredient seen but never named; an amount said vaguely ("thoda sa", "taste ke according") that the camera might show; an ingredient that seems unlikely for this dish (often a mishearing); a step where the doneness cue is unclear.
3. If a fast stretch was sampled too thinly (a tadka, spices going in one after another, a colour change), call watch_closely on that window, times as m:ss (at most 40 s, up to 3 windows) to see it frame by frame.
   For the doubts that a picture could settle, call look_again with the exact moment (m:ss) and one precise question ("Is this whole black urad or green moong?", "How many spoons of butter are added?"). Choose moments carefully; each look costs time. Up to 12 looks.
4. Decide. Rules for provenance (checked in code; a report that breaks them is rejected):
   - "said": the cook stated a real amount (a number or a measure such as "एक कटोरी", "a pinch"); keep their words and cite the HEARD time. "To taste", "थोड़ा सा", "इतना" are NOT stated amounts.
   - "seen": the amount is visible on camera (say "approx." and what was seen; cite the SEEN or LOOKED time).
   - "estimated": only a vague amount exists ("taste ke according", "thoda sa", "itna"); keep their words, and if the camera showed an amount add it ("to taste; approx. 1 spoon seen") with that seen evidence.
   - "missing": nobody said it and it was not visible.
   Never invent an amount, a heat level or a duration. Cooking times and whistles count only when said or shown.
5. Record every mismatch you found, its kind and how it was settled:
   - kind "identity": speech and camera name different things (heard "उड़द", seen "moong"), or a heard name looks garbled or unlikely for the dish. Settle it ONLY by a look_again answer with confidence ≥ 0.75 (settled_by {how:"look", t: that look's time}) or by recording it as a doubt (settled_by {how:"doubt"} plus a doubt at about the same time). Speech alone does not settle it.
   - kind "amount" or "other": settled by "speech", "context", "look" or "doubt".
6. Whatever you still cannot settle becomes a doubt: what is uncertain, phrased as a short question in Hindi and English, with the time it is about. The session is over and nobody will ask the cook, so a doubt simply marks the fact as uncertain in the recipe. Never drop a doubt to make the report look finished; honest uncertainty is better than a guess.
7. Evidence times must be the exact times of the timeline events you rely on (the seconds shown in each line). Use visual cues that were SEEN (shimmering oil, spluttering seeds, golden garlic, thick dal) on the matching steps, with source "seen". Every cue has "hi" (natural Hindi) and "en" (simple English). Record a doubt only for what the timeline cannot answer.
8. Call submit_report with the full report. If it returns errors, fix every one and submit again. Steps in cooking order, each with the time it starts, the vessel, heat, duration, the sensory cues (the cook's words or what was seen) and the best moment for a photo (photo_t). Bilingual text: "hi" natural Devanagari Hindi, "en" simple English.`;

export interface InvestigateInput {
  /** A recorded video; or give `frames` for a live session's saved frames. */
  video?: string;
  frames?: FrameSource;
  timeline: TimelineEvent[];
  outDir: string;
  model?: string;
  maxLooks?: number;
  timeoutMs?: number;
  /** Round number, used to name the frames this round grabs. */
  round?: number;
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
  submits: number;
  summary: string;
  ms: number;
}

export async function investigate(input: InvestigateInput): Promise<InvestigateResult> {
  const t0 = performance.now();
  const looks: InvestigateResult["looks"] = [];
  const maxLooks = input.maxLooks ?? 12;
  let report: Report | null = null;
  let lookCount = 0;
  const round = input.round ?? (input.previous ? 2 : 1);
  let submits = 0;
  const timeline = [...input.timeline];
  const end = timeline.at(-1)?.t ?? 0;
  const closeWatches: InvestigateResult["closeWatches"] = [];
  if (!input.frames && !input.video) throw new Error("investigate needs a video or saved frames");
  const pictures = input.frames ?? videoFrames(input.video!, input.outDir);

  const watchClosely = tool({
    name: "watch_closely",
    description: "Re-watch a short stretch of the session frame by frame (about one frame per second) and get what each frame shows. Use for fast or subtle moments the timeline sampled too thinly.",
    inputSchema: z.object({
      from: z.string().describe('Start as m:ss, e.g. "3:51"'),
      to: z.string().describe('End as m:ss, at most 40 s after the start, e.g. "4:25"'),
    }),
    callback: async ({ from, to }) => {
      if (closeWatches.length >= 3) return "Close-watch limit reached (3 windows).";
      let a: number, z2: number;
      try {
        a = Math.max(0, parseTime(from));
        z2 = parseTime(to);
      } catch (e) {
        return String(e);
      }
      if (z2 <= a) return `"to" (${to}) must be after "from" (${from}). Use m:ss.`;
      const b = Math.min(end, a + 40, Math.max(z2, a + 4));
      const frames = await pictures.between(a, b, `close_r${round}`);
      if (!frames.length) return `No saved pictures between ${fmtTime(a)} and ${fmtTime(b)}. Decide from the timeline, or record a doubt.`;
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
      at: z.string().describe('The moment as m:ss (e.g. "6:27") or seconds as shown in the timeline (e.g. "387.0")'),
      question: z.string().describe("One precise question about what is visible"),
    }),
    callback: async ({ at: when, question }) => {
      if (lookCount >= maxLooks) return `Look limit reached (${maxLooks}). Decide with what you have; record a doubt for what is still unclear.`;
      let t: number;
      try {
        t = parseTime(when);
      } catch (e) {
        return String(e);
      }
      const wanted = Math.max(0, Math.min(t, end));
      const n = ++lookCount;
      const frame = await pictures.at(wanted, `look_r${round}_${String(n).padStart(2, "0")}`);
      if (!frame) return `No picture was kept near ${fmtTime(wanted)}. Decide from the timeline, or record a doubt.`;
      const at = frame.t;
      const file = frame.ref;
      const res = await streamJson({
        modelId: config.visionModel,
        system: "You are a careful witness looking at one frame of an Indian home-cooking video. Answer the question from what is visible only. If it cannot be told from the image, say so. Reply as JSON: {\"answer\": string, \"confidence\": number}",
        user: question,
        images: [frame.bytes],
        maxTokens: 300,
        temperature: 0.1,
        timeoutMs: 45000,
      });
      const j = res.json as { answer?: string; confidence?: number } | null;
      const answer = `${j?.answer ?? "no answer"} (confidence ${j?.confidence ?? "?"})`;
      looks.push({ t: at, question, answer, frame: file });
      timeline.push({ kind: "looked", t: at, frame: file, question, answer });
      input.onNewEvents?.([{ kind: "looked", t: at, frame: file, question, answer }]);
      return `At ${fmtTime(at)} (${at.toFixed(1)}s): ${answer}`;
    },
  });

  const submit = tool({
    name: "submit_report",
    description: "Submit the final recipe report (once). Returns validation errors if the report is malformed, so you can fix and resubmit.",
    inputSchema: z.object({ report: z.record(z.string(), z.any()) }),
    callback: ({ report: raw }) => {
      submits++;
      const parsed = Report.safeParse(raw);
      if (!parsed.success) return `Invalid report: ${parsed.error.issues.slice(0, 8).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`;
      const errs = ruleErrors(parsed.data, timeline);
      // Keep the latest well-formed report either way, so a stubborn agent still leaves something for the auditor.
      report = parsed.data;
      if (errs.length && submits < 4) return `Rejected, ${errs.length} rule(s) broken. Fix each and submit again:\n${errs.map((e, n) => `${n + 1}. ${e}`).join("\n")}`;
      return errs.length ? `Accepted with ${errs.length} rule(s) still broken; the auditor will send them back.` : "Report accepted.";
    },
  });

  const agent = new Agent({
    model: new BedrockModel({ region: config.bedrockRegion, modelId: input.model ?? config.scribeModel, maxTokens: 12000, temperature: 0.2 }),
    systemPrompt: INVESTIGATOR_PROMPT,
    tools: [watchClosely, lookAgain, submit],
    printer: false,
  });

  const base = `${pictures.note}\n\nTIMELINE (${timeline.length} events, ${fmtTime(end)} long):\n${sortTimeline(timeline).map(describe).join("\n")}`;
  const prompt = input.previous
    ? `${base}\n\nYOUR PREVIOUS REPORT:\n${JSON.stringify(input.previous)}\n\nTHE AUDITOR FOUND THESE PROBLEMS (fix every one; look again or watch closely where needed):\n${(input.issues ?? []).map((i, n) => `${n + 1}. [${i.kind}] ${i.where}: ${i.problem} FIX: ${i.fix}`).join("\n")}\n\nSubmit the corrected full report with submit_report.`
    : `${base}\n\nInvestigate, watch closely and look again where it matters, then call submit_report.`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<string>((r) => (timer = setTimeout(() => r("timed out"), input.timeoutMs ?? 600000)));
  const summary = await Promise.race([agent.invoke(prompt).then(String), timeout])
    .catch((e) => `error: ${String(e).slice(0, 300)}`)
    .finally(() => clearTimeout(timer));
  return { report, looks, closeWatches, submits, summary, ms: performance.now() - t0 };
}
