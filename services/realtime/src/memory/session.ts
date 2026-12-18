/**
 * Cook memory inside one capture session: loads what is known about the cook
 * for the prompt, reports facts the brain used, decides when to ask once to
 * measure her katori / chammach / glass, measures the frame, and at the end
 * extracts new durable facts from the conversation.
 */
import type { CookFact, MeasureUnit, RecipeLedger } from "@svaad/contracts";
import { getApp, newId } from "../app/context";
import { log } from "../metrics";
import { extractCookFacts, type ExtractCall } from "./extract";
import { measureFact, memoryPromptSection, rememberedNote, vesselOf } from "./facts";
import { estimateVessel, type EstimateResult, type VisionCall } from "./measure";
import { actorIdFor, cookMemory } from "./store";

export interface SessionMemoryDeps {
  extract?: ExtractCall;
  vision?: VisionCall;
}

export class SessionMemory {
  facts: CookFact[] = [];
  /** At most one measuring ask per session; declined or done, it is not asked again. */
  measureAsked = false;
  private used = new Set<string>();

  constructor(
    private readonly userId: string,
    private readonly sessionId: string,
    private readonly deps: SessionMemoryDeps = {},
  ) {}

  private get memory() {
    return cookMemory(getApp().store);
  }

  /** Loads her facts (bounded, so a slow backend never delays the greeting) and returns the prompt section. */
  async load(timeoutMs = 2500): Promise<string> {
    try {
      const facts = await Promise.race([this.memory.list(this.userId), new Promise<null>((r) => setTimeout(() => r(null), timeoutMs))]);
      if (facts) this.facts = facts;
    } catch (e) {
      log("memory_load_failed", { session: this.sessionId, error: String(e) });
    }
    return this.prompt();
  }

  prompt(): string {
    return memoryPromptSection(this.facts);
  }

  /** Notes for facts the brain says it used, each once per session. */
  noteUsed(ids: string[]): { en: string; hi: string }[] {
    const out: { en: string; hi: string }[] = [];
    for (const id of ids) {
      const f = this.facts.find((x) => x.id === id);
      if (!f || this.used.has(id)) continue;
      this.used.add(id);
      out.push(rememberedNote(f));
    }
    return out;
  }

  /**
   * The vessel to ask about now, if any: she used a katori, chammach or glass
   * as a unit, her memory has no measure for it, the camera is not refused,
   * and nothing was asked to measure this session yet.
   */
  wantMeasure(ledger: RecipeLedger, cameraOn: boolean | null): MeasureUnit | null {
    if (this.measureAsked || cameraOn === false) return null;
    const known = new Set(this.facts.filter((f) => f.kind === "measure" && f.value).map((f) => f.value!.unit));
    for (const ing of ledger.ingredients) {
      const u = vesselOf(ing.quantity.unit);
      if (u && u !== "cup" && !known.has(u) && ing.quantity.provenance !== "missing") return u;
    }
    return null;
  }

  /** Measures a frame and remembers the result. The picture is kept privately as the fact's source. */
  async measure(image: Uint8Array, unit: MeasureUnit, at: { t: number | null }): Promise<EstimateResult & { fact?: CookFact }> {
    const res = await estimateVessel(image, unit, this.deps.vision);
    if (!res.ok) return res;
    let frameKey: string | null = `cooks/${actorIdFor(this.userId)}/measures/${newId("frm")}.jpg`;
    try {
      await getApp().media.put(frameKey, image, "image/jpeg");
    } catch {
      frameKey = null;
    }
    const fact = measureFact(unit, res.estimate.ml, "camera", { sessionId: this.sessionId, t: at.t, words: "", frameKey });
    try {
      this.facts = await this.memory.remember(this.userId, [fact]);
    } catch (e) {
      log("memory_save_failed", { session: this.sessionId, error: String(e) });
      this.facts = [...this.facts, fact];
    }
    this.used.add(this.facts.find((f) => f.kind === "measure" && f.value?.unit === unit)?.id ?? fact.id);
    return { ...res, fact };
  }

  /** After the call: new durable facts from what she said. Never throws. */
  async finish(history: { who: "cook" | "svaad" | "event"; text: string }[]): Promise<CookFact[]> {
    try {
      const found = await extractCookFacts(history, { sessionId: this.sessionId }, this.deps.extract);
      if (!found.length) return [];
      this.facts = await this.memory.remember(this.userId, found);
      log("memory_saved", { session: this.sessionId, facts: found.length });
      return found;
    } catch (e) {
      log("memory_extract_failed", { session: this.sessionId, error: String(e) });
      return [];
    }
  }
}
