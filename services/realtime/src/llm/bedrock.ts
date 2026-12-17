/**
 * Amazon Bedrock Converse streaming wrapper that returns one JSON object and
 * reports the spoken `say` field as soon as it is complete, so TTS can start
 * before the rest of the object is generated.
 */
import {
  BedrockRuntimeClient,
  ConverseStreamCommand,
  type ContentBlock,
  type Message,
  type SystemContentBlock,
} from "@aws-sdk/client-bedrock-runtime";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import { config } from "../config";

let client: BedrockRuntimeClient | null = null;
export function bedrock(): BedrockRuntimeClient {
  client ??= new BedrockRuntimeClient({
    region: config.bedrockRegion,
    requestHandler: new NodeHttpHandler({ connectionTimeout: 5000, requestTimeout: 30000 }),
    maxAttempts: 2,
  });
  return client;
}

export interface JsonCallOptions {
  modelId: string;
  system: string;
  user: string;
  images?: Uint8Array[];
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  /** Fires once when the "say" string (and "action", if it came first) is complete. */
  onSay?: (say: string, action: string | null) => void;
  signal?: AbortSignal;
}

export interface JsonCallResult {
  raw: string;
  json: unknown;
  firstTokenMs: number | null;
  sayMs: number | null;
  totalMs: number;
  inputTokens?: number;
  outputTokens?: number;
}

function supportsCachePoint(modelId: string) {
  return /amazon\.nova|anthropic\.claude/.test(modelId);
}

const SAY_RE = /"say"\s*:\s*"((?:[^"\\]|\\.)*)"/;
const ACTION_RE = /"action"\s*:\s*"(\w+)"/;

export function extractJsonObject(raw: string): unknown {
  let s = raw.trim();
  // Drop markdown fences and any reasoning preamble.
  s = s.replace(/^```(?:json)?/i, "").replace(/```\s*$/i, "").trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object in model output");
  const body = s.slice(start, end + 1);
  try {
    return JSON.parse(body);
  } catch {
    // Common repairs: trailing commas, smart quotes.
    const repaired = body.replace(/,\s*([}\]])/g, "$1").replace(/[“”]/g, '"');
    return JSON.parse(repaired);
  }
}

export async function streamJson(opts: JsonCallOptions): Promise<JsonCallResult> {
  const t0 = performance.now();
  const system: SystemContentBlock[] = [{ text: opts.system }];
  if (supportsCachePoint(opts.modelId)) system.push({ cachePoint: { type: "default" } });
  const content: ContentBlock[] = [];
  for (const img of opts.images ?? []) content.push({ image: { format: "jpeg", source: { bytes: img } } });
  content.push({ text: opts.user });
  const messages: Message[] = [{ role: "user", content }];

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? 12000);
  opts.signal?.addEventListener("abort", () => ac.abort(), { once: true });

  let raw = "";
  let firstTokenMs: number | null = null;
  let sayMs: number | null = null;
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  const RETRYABLE = /ServiceUnavailable|Throttling|ModelNotReady|InternalServer|ModelStreamError/;
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await bedrock().send(
          new ConverseStreamCommand({
            modelId: opts.modelId,
            system,
            messages,
            inferenceConfig: { maxTokens: opts.maxTokens ?? 900, temperature: opts.temperature ?? 0.2 },
          }),
          { abortSignal: ac.signal },
        );
        for await (const ev of res.stream ?? []) {
          const piece = ev.contentBlockDelta?.delta?.text;
          if (piece) {
            firstTokenMs ??= performance.now() - t0;
            raw += piece;
            if (sayMs == null) {
              const m = SAY_RE.exec(raw);
              if (m) {
                sayMs = performance.now() - t0;
                let say = "";
                try {
                  say = JSON.parse(`"${m[1]}"`);
                } catch {
                  say = m[1] ?? "";
                }
                opts.onSay?.(say, ACTION_RE.exec(raw)?.[1] ?? null);
              }
            }
          }
          if (ev.metadata?.usage) {
            inputTokens = ev.metadata.usage.inputTokens;
            outputTokens = ev.metadata.usage.outputTokens;
          }
        }
        break;
      } catch (err) {
        // Retry a capacity error once, but only before any text arrived: a
        // retry after the cook already heard part of the reply would repeat it.
        const name = (err as Error)?.name ?? "";
        if (attempt >= 1 || raw.length > 0 || ac.signal.aborted || !RETRYABLE.test(name)) throw err;
        await Bun.sleep(250);
      }
    }
  } finally {
    clearTimeout(timer);
  }
  const json = extractJsonObject(raw);
  return { raw, json, firstTokenMs, sayMs, totalMs: performance.now() - t0, inputTokens, outputTokens };
}
