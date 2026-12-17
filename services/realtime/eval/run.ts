/**
 * Runs the brain evaluation suite against real Bedrock.
 *
 *   bun eval/run.ts [--model <id>] [--case <substring>] [--concurrency 4] [--repeat 1]
 *
 * Prints failures, the pass rate and latency percentiles, and writes a JSON
 * report to eval/reports/.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { emptyLedger } from "@svaad/contracts";
import { CaptureBrain, sessionStartEvent, type TurnOutcome } from "../src/brain/capture";
import { applyOps } from "../src/brain/ledger-ops";
import { config } from "../src/config";
import { CASES, type EvalCase } from "./cases";

const args = process.argv.slice(2);
const arg = (k: string, d?: string) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const model = arg("model", config.turnModel)!;
const filter = arg("case");
const concurrency = Number(arg("concurrency", "4"));
const repeat = Number(arg("repeat", "1"));
const verbose = args.includes("--verbose");

interface CheckResult {
  caseId: string;
  turn: number;
  check: string;
  pass: boolean;
  msg?: string;
}
interface TurnLog {
  caseId: string;
  turn: number;
  cook?: string;
  heard: string;
  action: string;
  say: string;
  asks: unknown;
  camera: unknown;
  photo: unknown;
  timer: unknown;
  ops: number;
  opErrors: string[];
  failed?: string;
  firstTokenMs: number | null;
  sayMs: number | null;
  totalMs: number;
}

async function runCase(c: EvalCase): Promise<{ checks: CheckResult[]; turns: TurnLog[] }> {
  let ledger = emptyLedger(`eval_${c.id}`);
  if (c.setup?.ops) ledger = applyOps(ledger, c.setup.ops).ledger;
  const brain = new CaptureBrain(ledger, { model, visionModel: model });
  for (const h of c.setup?.history ?? []) brain.history.push(h);
  for (const a of c.setup?.asked ?? []) brain.markAsked(a.about, a.ref ?? null);
  if (c.greet) {
    await brain.turn({ utterance: null, event: sessionStartEvent(c.lang === "en" ? "en" : "hi") });
    if (brain.ledger.cook.mode === "unknown") brain.markAsked("name", null);
    brain.markAsked("dish", null);
  }
  const checks: CheckResult[] = [];
  const turns: TurnLog[] = [];
  for (const [ti, t] of c.turns.entries()) {
    const o: TurnOutcome = await brain.turn({ utterance: t.cook ?? null, event: t.event ?? null });
    turns.push({
      caseId: c.id,
      turn: ti,
      cook: t.cook,
      heard: o.decision.heard,
      action: o.decision.action,
      say: o.decision.say,
      asks: o.decision.asks,
      camera: o.decision.camera,
      photo: o.decision.photo,
      timer: o.decision.timer,
      ops: o.ops.length,
      opErrors: o.opErrors,
      failed: o.failed,
      ...o.timings,
    });
    if (o.failed) checks.push({ caseId: c.id, turn: ti, check: "model_call", pass: false, msg: o.failed });
    for (const [name, fn] of Object.entries(t.checks ?? {})) {
      let r: string | true;
      try {
        r = fn(o, brain);
      } catch (e) {
        r = `threw ${e}`;
      }
      checks.push({ caseId: c.id, turn: ti, check: name, pass: r === true, msg: r === true ? undefined : r });
    }
    if (verbose) console.log(`  [${c.id}#${ti}] ${o.decision.action}: ${o.decision.say}  (${o.timings.sayMs?.toFixed(0)}ms)`);
  }
  return { checks, turns };
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]!);
      }
    }),
  );
  return out;
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
};

const selected = CASES.filter((c) => !filter || c.id.includes(filter));
const jobs = Array.from({ length: repeat }, () => selected).flat();
console.log(`Svaad brain eval: model=${model} cases=${selected.length} repeat=${repeat}`);
const t0 = performance.now();
const results = await pool(jobs, concurrency, runCase);
const checks = results.flatMap((r) => r.checks);
const turns = results.flatMap((r) => r.turns);

for (const f of checks.filter((c) => !c.pass)) {
  const t = turns.find((x) => x.caseId === f.caseId && x.turn === f.turn);
  console.log(`FAIL ${f.caseId}#${f.turn} ${f.check}: ${f.msg}`);
  if (t) console.log(`     cook: ${t.cook}\n     svaad(${t.action}): ${t.say}\n     heard: ${t.heard}`);
}

const caseIds = [...new Set(jobs.map((j) => j.id))];
const casePass = results.filter((r) => r.checks.every((c) => c.pass)).length;
const passed = checks.filter((c) => c.pass).length;
const say = turns.map((t) => t.sayMs ?? t.totalMs);
const total = turns.map((t) => t.totalMs);
const first = turns.map((t) => t.firstTokenMs).filter((x): x is number => x != null);
const summary = {
  model,
  at: new Date().toISOString(),
  cases: caseIds.length,
  runs: results.length,
  casePassRate: casePass / results.length,
  checkPassRate: passed / checks.length,
  checks: { passed, total: checks.length },
  latencyMs: {
    firstToken: { p50: pct(first, 50), p95: pct(first, 95) },
    sayReady: { p50: pct(say, 50), p95: pct(say, 95) },
    total: { p50: pct(total, 50), p95: pct(total, 95) },
  },
  opErrors: turns.flatMap((t) => t.opErrors),
  wallSec: (performance.now() - t0) / 1000,
};
console.log(JSON.stringify(summary, null, 2));
mkdirSync(new URL("./reports/", import.meta.url), { recursive: true });
const file = new URL(`./reports/${model.replace(/[^\w.-]+/g, "_")}-${Date.now()}.json`, import.meta.url);
writeFileSync(file, JSON.stringify({ summary, checks, turns }, null, 2));
console.log(`report: ${file.pathname}`);
