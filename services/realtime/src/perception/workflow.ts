/**
 * Svaad's understanding workflow for one cooking session. It is a graph with
 * parallel branches and loops, not a straight line:
 *
 *            ┌─► hear (speech to text) ──┐
 *   session ─┤                           ├─► timeline ─► investigate ─► audit ─ pass ─► done
 *            └─► watch (keyframes, vision)┘       ▲          │   ▲          │
 *                                                 │          │   └─ revise ─┘ (issues, max rounds)
 *                                                 │          ├─► watch_closely  (Loop A: more frames)
 *                                                 │          ├─► look_again     (sharper frame + question)
 *                                                 │          └─► doubts ─► the cook (Loop C, live only)
 *                                                 └──────────── new evidence ◄──┘
 *
 * Locally each node is a function; deployed, the same nodes become AWS Step
 * Functions states (parallel branch, task states, a choice state for the
 * audit verdict and a loop counter). Every node writes a trace entry so a run
 * can be inspected step by step.
 */
import { join } from "node:path";
import { audit, type Issue } from "./auditor";
import { transcribe } from "./hearing";
import { investigate, type Report } from "./investigator";
import { audioPcm, keyframes, type Keyframe } from "./media";
import { repair } from "./rules";
import { sortTimeline, type TimelineEvent } from "./timeline";
import { watch } from "./watcher";
import type { SttProvider } from "../voice/types";

export interface TraceEntry {
  node: string;
  round?: number;
  startedAt: string;
  ms: number;
  detail: Record<string, unknown>;
}

export interface WorkflowResult {
  report: Report | null;
  passed: boolean;
  rounds: number;
  issuesByRound: Issue[][];
  repairsByRound: string[][];
  timeline: TimelineEvent[];
  trace: TraceEntry[];
}

export interface WorkflowOptions {
  video: string;
  outDir: string;
  stt: SttProvider;
  maxRounds?: number;
  /** Optional cache: read/write a stage's output so reruns skip finished nodes. */
  cache?: <T>(name: string, make: () => Promise<T>) => Promise<T>;
  log?: (line: string) => void;
}

export async function runWorkflow(o: WorkflowOptions): Promise<WorkflowResult> {
  const trace: TraceEntry[] = [];
  const log = o.log ?? (() => {});
  const cache = o.cache ?? (<T>(_: string, make: () => Promise<T>) => make());
  const node = async <T>(name: string, detail: (r: T) => Record<string, unknown>, fn: () => Promise<T>, round?: number): Promise<T> => {
    const startedAt = new Date().toISOString();
    const t0 = performance.now();
    log(`▶ ${name}${round ? ` (round ${round})` : ""}`);
    const r = await fn();
    const entry: TraceEntry = { node: name, ...(round ? { round } : {}), startedAt, ms: Math.round(performance.now() - t0), detail: detail(r) };
    trace.push(entry);
    log(`✔ ${name}${round ? ` (round ${round})` : ""} ${(entry.ms / 1000).toFixed(1)} s ${JSON.stringify(entry.detail)}`);
    return r;
  };

  // Parallel branch: hearing and watching do not depend on each other.
  const [heard, seen] = await Promise.all([
    node("hear", (r: TimelineEvent[]) => ({ utterances: r.length }), () =>
      cache("heard.json", async () => transcribe(o.stt, await audioPcm(o.video), { speed: 4 })),
    ),
    node("watch", (r: TimelineEvent[]) => ({ frames: r.length, useful: r.filter((e) => e.kind === "seen" && e.obs.useful).length }), async () => {
      const frames = await cache<Keyframe[]>("keyframes.json", () => keyframes(o.video, join(o.outDir, "frames")));
      return cache("seen.json", () => watch(frames, { concurrency: 6 }));
    }),
  ]);

  // The timeline grows as later nodes gather more evidence (close watches, second looks).
  const timeline: TimelineEvent[] = sortTimeline([...heard, ...seen]);
  const addEvents = (events: TimelineEvent[]) => timeline.push(...events);

  const maxRounds = o.maxRounds ?? 3;
  let report: Report | null = null;
  let issues: Issue[] = [];
  const issuesByRound: Issue[][] = [];
  const repairsByRound: string[][] = [];
  let passed = false;
  let round = 0;
  while (round < maxRounds) {
    round++;
    const inv = await node(
      "investigate",
      (r: Awaited<ReturnType<typeof investigate>>) => ({ report: !!r.report, submits: r.submits, looks: r.looks.length, closeWatches: r.closeWatches, ingredients: r.report?.ingredients.length, steps: r.report?.steps.length, doubts: r.report?.doubts.length }),
      () => investigate({ video: o.video, outDir: o.outDir, timeline: sortTimeline(timeline), previous: report, issues, onNewEvents: addEvents, maxLooks: round === 1 ? 12 : 6, round }),
      round,
    );
    if (inv.report) report = inv.report;
    if (!report) break;
    // Deterministic fixes (evidence times, photo frames) before the audit, so the auditor spends its effort on judgement.
    const fixed: { report: Report; repairs: string[] } = repair(report, sortTimeline(timeline));
    report = fixed.report;
    repairsByRound.push(fixed.repairs);
    log(`  repairs: ${fixed.repairs.length}`);
    const verdict = await node(
      "audit",
      (r: Awaited<ReturnType<typeof audit>>) => ({ pass: r.pass, verdict: r.verdict, codeIssues: r.codeIssues, agentIssues: r.agentIssues }),
      () => audit(report!, sortTimeline(timeline)),
      round,
    );
    issues = verdict.issues;
    issuesByRound.push(issues);
    if (verdict.pass) {
      passed = true;
      break;
    }
  }
  return { report, passed, rounds: round, issuesByRound, repairsByRound, timeline: sortTimeline(timeline), trace };
}
