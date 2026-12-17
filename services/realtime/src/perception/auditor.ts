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
import { describe, fmtTime, type TimelineEvent } from "./timeline";

export interface Issue {
  kind: "evidence" | "clash" | "unsupported" | "missing_cue" | "wasted_doubt" | "missing_step" | "other";
  where: string;
  problem: string;
  fix: string;
}

const STOP = new Set(["the", "and", "with", "for", "of", "a", "an", "to", "in", "is", "it", "powder", "seeds", "fresh", "whole", "for", "water"]);
const norm = (s: string) => s.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
// Short Devanagari words ("घी", "नमक") are real ingredient names; short Latin words are mostly filler.
const words = (s: string) => norm(s).split(" ").filter((w) => !STOP.has(w) && (w.length > 2 || (/[^\x00-\x7f]/.test(w) && w.length > 1)));

function eventText(e: TimelineEvent) {
  if (e.kind === "heard") return e.text;
  if (e.kind === "looked") return `${e.question} ${e.answer}`;
  const o = e.obs;
  return [o.vessel, ...(o.contents ?? []), o.state, o.action, ...(o.added ?? []).map((a) => `${a.item} ${a.amount_seen ?? ""}`), o.hands, o.cue, o.text_on_screen].filter(Boolean).join(" ");
}

function mentions(e: TimelineEvent, terms: string[]) {
  const t = norm(eventText(e));
  return terms.some((w) => t.includes(w));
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

/** Code check 2: vague or missing amount in the report, while the camera saw an amount of the same thing. */
export function findClashes(report: Report, timeline: TimelineEvent[]): Issue[] {
  const issues: Issue[] = [];
  for (const i of report.ingredients) {
    if (i.provenance === "said" || i.provenance === "seen") continue;
    const terms = words(i.en);
    if (!terms.length) continue;
    const sightings = timeline.flatMap((e) =>
      e.kind === "seen"
        ? (e.obs.added ?? []).filter((a) => a.amount_seen && terms.some((w) => norm(a.item).includes(w))).map((a) => `${fmtTime(e.t)}: ${a.item} (${a.amount_seen})`)
        : [],
    );
    if (!sightings.length) continue;
    issues.push({
      kind: "clash",
      where: i.en,
      problem: `Recorded as "${i.quantity ?? "missing"}" (${i.provenance}) but the camera saw an amount: ${sightings.slice(0, 3).join("; ")}.`,
      fix: "Record it as a mismatch (her words vs what was seen), keep her words, add the seen amount as approx. evidence, and look again if unsure.",
    });
  }
  return issues;
}

export const AUDITOR_PROMPT = `You are the auditor for Svaad's recipe pipeline. You check a recipe REPORT, built by an investigator agent, against the TIMELINE of what was heard and seen. You do not rewrite the recipe; you find problems precisely so the investigator can fix them.

Check:
1. unsupported: a fact (ingredient, amount, step, heat, duration, cue) that nothing in the timeline supports, or that contradicts it.
2. missing_cue: visual doneness cues that were SEEN (oil shimmering, seeds spluttering, onions golden, dal thick and creamy) but are not on the matching step. A cook's eye is the most valuable part of the recipe.
3. wasted_doubt: a question for the cook that the timeline already answers.
4. missing_step: an action seen or heard that is not in the steps, or steps out of order.
5. clash: heard and seen disagree and the report does not say so.
Code checks (evidence times, seen amounts) are given to you already; do not repeat them, but you may add to them.

Be strict but fair: only real problems, each with the time and an exact fix. Call submit_audit once with verdict "pass" (no important problems left) or "revise".`;

export async function audit(report: Report, timeline: TimelineEvent[], opts: { model?: string; timeoutMs?: number } = {}) {
  const codeIssues = [...checkEvidence(report, timeline), ...findClashes(report, timeline)];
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
      agentIssues = a.issues;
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
  const timeout = new Promise<void>((r) => setTimeout(r, opts.timeoutMs ?? 300000));
  await Promise.race([agent.invoke(prompt).catch((e) => console.warn(JSON.stringify({ event: "audit_error", error: String(e).slice(0, 200) }))), timeout]);

  const issues = [...codeIssues, ...agentIssues];
  // Code checks are hard requirements: evidence and clashes must be fixed before a pass.
  const pass = verdict === "pass" && codeIssues.length === 0;
  return { pass, verdict, issues, codeIssues: codeIssues.length, agentIssues: agentIssues.length };
}
