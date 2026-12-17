/**
 * The auditor checks the investigator's recipe against the timeline before it
 * becomes a book. Two layers:
 *  - Code checks (no model): every piece of evidence must point at a real
 *    event near the cited time, and an amount the camera saw must not be lost
 *    when she only gave a vague amount ("swaad anusaar", "thoda sa").
 *  - An auditor agent (Strands Agents on Bedrock) for judgement: facts the
 *    timeline does not support, visual doneness cues left out, doubts the
 *    video already answers, steps that are missing or out of order.
 * Issues go back to the investigator for a revision; the loop ends when the
 * auditor passes the report or the round limit is reached.
 */
import { Agent, BedrockModel, tool } from "@strands-agents/sdk";
import { z } from "zod";
import { config } from "../config";
import type { Report } from "./investigator";
import { clashes, mentions, ruleErrors, words } from "./rules";
import { describe, fmtTime, type TimelineEvent } from "./timeline";

export interface Issue {
  kind: "evidence" | "rule" | "clash" | "unsupported" | "missing_cue" | "wasted_doubt" | "missing_step" | "other";
  where: string;
  problem: string;
  fix: string;
}

/** Code check 1: each cited time must have an event of that source mentioning the fact within ±6 s. */
export function checkEvidence(report: Report, timeline: TimelineEvent[]): Issue[] {
  const issues: Issue[] = [];
  const check = (label: string, terms: string[], ev: Report["ingredients"][number]["evidence"]) => {
    for (const e of ev) {
      const near = timeline.filter((x) => x.kind === e.source && Math.abs(x.t - e.t) <= 6);
      if (near.some((x) => mentions(x, terms))) continue;
      const elsewhere = timeline.filter((x) => x.kind === e.source && mentions(x, terms)).map((x) => fmtTime(x.t));
      issues.push({
        kind: "evidence",
        where: `${label} @ ${fmtTime(e.t)} (${e.source})`,
        problem: `No ${e.source} event near ${fmtTime(e.t)} mentions it.`,
        fix: elsewhere.length ? `It is ${e.source} at ${elsewhere.slice(0, 4).join(", ")}; cite the right time.` : `Nothing in the timeline supports this evidence; remove it or find real evidence.`,
      });
    }
  };
  for (const i of report.ingredients) check(i.en, [...words(i.en), ...words(i.hi)], i.evidence);
  return issues;
}

/** Code check 2: an amount the camera saw, lost behind a vague or missing amount (whatever the label says). */
export function findClashes(report: Report, timeline: TimelineEvent[]): Issue[] {
  return clashes(report, timeline).map((c) => ({
    kind: "clash" as const,
    where: c.ingredient,
    problem: `Recorded as "${c.quantity ?? "missing"}" (${c.provenance}) but the camera saw an amount: ${c.sightings.slice(0, 3).join("; ")}.`,
    fix: 'Keep her words, add the seen amount ("approx. …") with that seen evidence, make provenance "estimated" or "seen", and record the mismatch. Look again if unsure.',
  }));
}

/** Code check 3: the hard rules the investigator's submit tool also enforces. */
export function findRuleBreaks(report: Report, timeline: TimelineEvent[]): Issue[] {
  return ruleErrors(report, timeline).map((e) => ({ kind: "rule" as const, where: e.split(":")[0]!, problem: e, fix: "See the problem text." }));
}

/**
 * The auditor agent sometimes reports problems that are not there. Drop the
 * ones code can disprove: a missing cue on a step that already has a seen cue.
 */
export function dropFalseAlarms(report: Report, issues: Issue[]): Issue[] {
  const steps = [...report.steps].sort((a, b) => a.t - b.t);
  const stepAt = (t: number) => steps.filter((s) => s.t <= t + 3).at(-1);
  return issues.filter((i) => {
    if (i.kind !== "missing_cue") return true;
    const m = `${i.where} ${i.problem}`.match(/(\d+):(\d{2})/);
    if (!m) return true;
    const s = stepAt(Number(m[1]) * 60 + Number(m[2]));
    return !s?.cues.some((c) => c.source !== "heard");
  });
}

export const AUDITOR_PROMPT = `You are the auditor for Svaad's recipe pipeline. You check a recipe REPORT, built by an investigator agent, against the TIMELINE of what was heard and seen. You do not rewrite the recipe; you find problems precisely so the investigator can fix them.

Check:
1. unsupported: a fact (ingredient, amount, step, heat, duration, cue) that nothing in the timeline supports, or that contradicts it.
2. missing_cue: visual doneness cues that were SEEN (oil shimmering, seeds spluttering, onions golden, dal thick and creamy) but are not on the matching step. A cook's eye is the most valuable part of the recipe.
3. wasted_doubt: a question for the cook that the timeline already answers.
4. missing_step: an action seen or heard that is not in the steps, or steps out of order.
5. clash: heard and seen disagree and the report does not say so.
Code checks (evidence times, seen amounts, provenance and identity rules) are given to you already; do not repeat them, but you may add to them.

Be strict but fair: only real problems, each with the time and an exact fix. Call submit_audit once with verdict "pass" (no important problems left) or "revise".`;

export async function audit(report: Report, timeline: TimelineEvent[], opts: { model?: string; timeoutMs?: number } = {}) {
  const codeIssues = [...checkEvidence(report, timeline), ...findClashes(report, timeline), ...findRuleBreaks(report, timeline)];
  let agentIssues: Issue[] = [];
  let verdict = "revise" as "pass" | "revise";

  const submit = tool({
    name: "submit_audit",
    description: "Submit the audit once: a verdict and the list of problems.",
    inputSchema: z.object({
      verdict: z.enum(["pass", "revise"]),
      issues: z.array(
        z.object({
          kind: z.enum(["unsupported", "missing_cue", "wasted_doubt", "missing_step", "clash", "other"]),
          where: z.string(),
          problem: z.string(),
          fix: z.string(),
        }),
      ),
    }),
    callback: (a) => {
      verdict = a.verdict;
      agentIssues = dropFalseAlarms(report, a.issues);
      return "Audit recorded.";
    },
  });
  const agent = new Agent({
    model: new BedrockModel({ region: config.bedrockRegion, modelId: opts.model ?? config.scribeModel, maxTokens: 6000, temperature: 0.1 }),
    systemPrompt: AUDITOR_PROMPT,
    tools: [submit],
    printer: false,
  });
  const prompt = `TIMELINE:\n${timeline.map(describe).join("\n")}\n\nREPORT:\n${JSON.stringify(report)}\n\nCODE CHECK ISSUES (${codeIssues.length}):\n${codeIssues.map((i) => `- [${i.kind}] ${i.where}: ${i.problem}`).join("\n") || "none"}\n\nAudit the report, then call submit_audit.`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((r) => (timer = setTimeout(r, opts.timeoutMs ?? 300000)));
  await Promise.race([agent.invoke(prompt).catch((e) => console.warn(JSON.stringify({ event: "audit_error", error: String(e).slice(0, 200) }))), timeout]);
  clearTimeout(timer);

  const issues = [...codeIssues, ...agentIssues];
  // Code checks are hard requirements: evidence and clashes must be fixed before a pass.
  const pass = verdict === "pass" && codeIssues.length === 0;
  return { pass, verdict, issues, codeIssues: codeIssues.length, agentIssues: agentIssues.length };
}
