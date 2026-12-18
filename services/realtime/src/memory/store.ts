/**
 * Where cook facts are kept. One interface, two backends:
 *
 * - AgentCore: Amazon Bedrock AgentCore Memory (MEMORY_ID set). Each fact is
 *   one event (JSON blob) under actor = the cook and a fixed session
 *   "cook-facts". Listing reads all events and keeps the newest per fact id;
 *   an update writes a new event and deletes the older ones; forgetting a fact
 *   deletes its events, which AgentCore removes permanently. Events expire
 *   after the memory's event expiry (365 days), so a fact older than 300
 *   days is written again when it is read.
 * - Store: the app's own store (memory file locally, DynamoDB or S3 deployed),
 *   used when MEMORY_ID is empty, so local dev and tests need no AWS.
 */
import {
  BedrockAgentCoreClient,
  CreateEventCommand,
  DeleteEventCommand,
  ListEventsCommand,
  type Event as AcEvent,
} from "@aws-sdk/client-bedrock-agentcore";
import { CookFact } from "@svaad/contracts";
import { config } from "../config";
import type { Store } from "../store/types";
import type { HomeMeasures } from "@svaad/contracts/health";
import { measuresOf, mergeFacts } from "./facts";

export interface CookMemoryStore {
  readonly kind: "agentcore" | "store";
  list(userId: string): Promise<CookFact[]>;
  /** Merges the facts in (newer wins on the same topic) and returns the full list. */
  remember(userId: string, facts: CookFact[]): Promise<CookFact[]>;
  /** False when the cook has no fact with that id. */
  forget(userId: string, id: string): Promise<boolean>;
}

const byTime = (a: CookFact, b: CookFact) => a.at.localeCompare(b.at);

export class StoreMemory implements CookMemoryStore {
  readonly kind = "store" as const;
  constructor(private readonly store: Store) {}
  async list(userId: string) {
    return (await this.store.getCookFacts(userId)).sort(byTime);
  }
  async remember(userId: string, facts: CookFact[]) {
    const { facts: all, changed } = mergeFacts(await this.list(userId), facts);
    if (changed.length) await this.store.putCookFacts(userId, all);
    return all;
  }
  async forget(userId: string, id: string) {
    const all = await this.list(userId);
    const left = all.filter((f) => f.id !== id);
    if (left.length === all.length) return false;
    await this.store.putCookFacts(userId, left);
    return true;
  }
}

/** The calls the AgentCore backend makes; the real client in production, a fake in tests. */
export interface AgentCoreLike {
  send(cmd: CreateEventCommand | ListEventsCommand | DeleteEventCommand): Promise<unknown>;
}

const SESSION = "cook-facts";
const REFRESH_AFTER_MS = 300 * 24 * 3600 * 1000;

/** AgentCore actor ids allow letters, digits and - _ / : ; anything else becomes "-". */
export function actorIdFor(userId: string): string {
  const s = userId.replace(/[^a-zA-Z0-9_/-]/g, "-").slice(0, 200);
  const head = /^[a-zA-Z0-9]/.test(s) ? s : `u${s}`;
  return /[a-zA-Z0-9_-]$/.test(head) ? head : `${head}0`;
}

function factOf(e: AcEvent): CookFact | null {
  for (const p of e.payload ?? []) {
    const raw = "blob" in p ? p.blob : undefined;
    if (raw == null) continue;
    try {
      const v = typeof raw === "string" ? JSON.parse(raw) : raw;
      const parsed = CookFact.safeParse((v as { fact?: unknown })?.fact ?? v);
      if (parsed.success) return parsed.data;
    } catch {
      // Not ours, or damaged: skip it.
    }
  }
  return null;
}

export class AgentCoreMemory implements CookMemoryStore {
  readonly kind = "agentcore" as const;
  constructor(
    private readonly memoryId: string,
    private readonly client: AgentCoreLike = new BedrockAgentCoreClient({ region: config.memoryRegion }),
  ) {}

  /** Every stored event for this cook, with the fact it holds. */
  private async events(userId: string) {
    const out: { eventId: string; ts: number; fact: CookFact }[] = [];
    let nextToken: string | undefined;
    let pages = 0;
    do {
      const r = (await this.client.send(
        new ListEventsCommand({ memoryId: this.memoryId, actorId: actorIdFor(userId), sessionId: SESSION, includePayloads: true, maxResults: 100, nextToken }),
      )) as { events?: AcEvent[]; nextToken?: string };
      for (const e of r.events ?? []) {
        const fact = factOf(e);
        if (fact && e.eventId) out.push({ eventId: e.eventId, ts: e.eventTimestamp ? new Date(e.eventTimestamp).getTime() : Date.parse(fact.at), fact });
      }
      nextToken = r.nextToken;
    } while (nextToken && ++pages < 20);
    return out;
  }

  async list(userId: string) {
    const events = await this.events(userId);
    const newest = new Map<string, { ts: number; fact: CookFact }>();
    for (const e of events) {
      const prev = newest.get(e.fact.id);
      if (!prev || e.ts >= prev.ts) newest.set(e.fact.id, e);
    }
    // Keep old facts alive past the event expiry: write them again, then drop the old events.
    const stale = [...newest.values()].filter((x) => Date.now() - x.ts > REFRESH_AFTER_MS);
    if (stale.length)
      void (async () => {
        for (const x of stale) {
          await this.put(userId, x.fact);
          await this.drop(userId, events.filter((e) => e.fact.id === x.fact.id && e.ts <= x.ts).map((e) => e.eventId));
        }
      })().catch(() => undefined);
    return [...newest.values()].map((x) => x.fact).sort(byTime);
  }

  private async put(userId: string, fact: CookFact) {
    await this.client.send(
      new CreateEventCommand({
        memoryId: this.memoryId,
        actorId: actorIdFor(userId),
        sessionId: SESSION,
        eventTimestamp: new Date(),
        payload: [{ blob: JSON.stringify({ fact }) }],
        metadata: { factId: { stringValue: fact.id } },
      }),
    );
  }

  private async drop(userId: string, eventIds: string[]) {
    await Promise.all(
      eventIds.map((eventId) =>
        this.client
          .send(new DeleteEventCommand({ memoryId: this.memoryId, actorId: actorIdFor(userId), sessionId: SESSION, eventId }))
          .catch(() => undefined),
      ),
    );
  }

  async remember(userId: string, facts: CookFact[]) {
    const events = await this.events(userId);
    const current = await this.list(userId);
    const { facts: all, changed } = mergeFacts(current, facts);
    for (const f of changed) {
      await this.put(userId, f);
      // The older versions of this fact are no longer needed.
      await this.drop(userId, events.filter((e) => e.fact.id === f.id).map((e) => e.eventId));
    }
    return all;
  }

  async forget(userId: string, id: string) {
    const mine = (await this.events(userId)).filter((e) => e.fact.id === id);
    if (!mine.length) return false;
    await this.drop(userId, mine.map((e) => e.eventId));
    return true;
  }
}

let memory: CookMemoryStore | null = null;
/** AgentCore Memory when MEMORY_ID is set, otherwise the app store. */
export function cookMemory(store: Store): CookMemoryStore {
  memory ??= config.memoryId ? new AgentCoreMemory(config.memoryId) : new StoreMemory(store);
  return memory;
}
export function setCookMemory(m: CookMemoryStore | null) {
  memory = m;
}

/**
 * A cook's own measures for nutrition (her katori, chammach, glass). Bounded
 * and never throws: without them the generic household ranges are used.
 */
export async function measuresFor(store: Store, userId: string, timeoutMs = 2000): Promise<HomeMeasures> {
  try {
    const facts = await Promise.race([cookMemory(store).list(userId), new Promise<null>((r) => setTimeout(() => r(null), timeoutMs))]);
    return facts ? measuresOf(facts) : {};
  } catch {
    return {};
  }
}
