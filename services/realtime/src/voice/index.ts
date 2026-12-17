import { config } from "../config";
import { forSpeech } from "./pronounce";
import { GnaniStt, GnaniTts, GnaniTtsWs } from "./gnani";
import { SarvamStt, SarvamTts } from "./sarvam";
import type { SttProvider, TtsChunk, TtsProvider } from "./types";

/** Provider that never produces audio; the session then runs text-only. */
export const noneTts: TtsProvider = { name: "none", synthesize: async () => {} };

export function pickStt(): SttProvider | null {
  const p = config.sttProvider;
  if ((p === "auto" || p === "gnani") && config.gnaniApiKey) return new GnaniStt(config.gnaniApiKey, { minSilenceMs: config.sttMinSilenceMs });
  if ((p === "auto" || p === "sarvam") && config.sarvamApiKey) return new SarvamStt(config.sarvamApiKey);
  return null;
}

/** Fallback chain: if a provider fails before producing audio, try the next one. */
export class FallbackTts implements TtsProvider {
  constructor(private readonly chain: TtsProvider[]) {}
  get name() {
    return this.chain[0]?.name ?? "none";
  }
  async warm() {
    await this.chain[0]?.warm?.();
  }
  close() {
    for (const p of this.chain) p.close?.();
  }
  async synthesize(...args: Parameters<TtsProvider["synthesize"]>) {
    let last: unknown;
    for (const p of this.chain) {
      let produced = false;
      try {
        await p.synthesize(args[0], args[1], (c) => ((produced = true), args[2](c)), args[3]);
        return;
      } catch (e) {
        last = e;
        if (produced || args[3]?.aborted) throw e; // do not double-speak
      }
    }
    if (last) throw last;
  }
}

/**
 * Process-wide cache of short phrases (greetings, "achha ji", "theek hai"):
 * a hit plays with no TTS round trip at all. Only complete, un-aborted
 * syntheses are stored.
 */
const phraseCache = new Map<string, TtsChunk[]>();
const PHRASE_MAX_CHARS = 80;
const PHRASE_CACHE_SIZE = 300;

export class CachedTts implements TtsProvider {
  constructor(private readonly inner: TtsProvider) {}
  get name() {
    return this.inner.name;
  }
  warm() {
    return this.inner.warm?.() ?? Promise.resolve();
  }
  close() {
    this.inner.close?.();
  }
  async synthesize(...[written, lang, onChunk, signal]: Parameters<TtsProvider["synthesize"]>) {
    const text = forSpeech(written, lang);
    const key = `${this.inner.name}|${lang}|${text.trim()}`;
    const hit = phraseCache.get(key);
    if (hit) {
      phraseCache.delete(key);
      phraseCache.set(key, hit); // LRU touch
      for (const c of hit) if (!signal?.aborted) onChunk(c);
      return;
    }
    const cacheable = text.length <= PHRASE_MAX_CHARS;
    const chunks: TtsChunk[] = [];
    await this.inner.synthesize(text, lang, (c) => (cacheable && chunks.push(c), onChunk(c)), signal);
    if (cacheable && chunks.length && !signal?.aborted) {
      phraseCache.set(key, chunks);
      if (phraseCache.size > PHRASE_CACHE_SIZE) phraseCache.delete(phraseCache.keys().next().value!);
    }
  }
}

/** Per-session TTS: Gnani WebSocket → Gnani SSE → Sarvam, behind the phrase cache. */
export function ttsChain(): TtsProvider {
  const chain: TtsProvider[] = [];
  const p = config.ttsProvider;
  if (config.gnaniApiKey && (p === "auto" || p === "gnani")) {
    if (config.gnaniTtsTransport === "ws") chain.push(new GnaniTtsWs(config.gnaniApiKey));
    chain.push(new GnaniTts(config.gnaniApiKey));
  }
  if (config.sarvamApiKey && (p === "auto" || p === "sarvam")) chain.push(new SarvamTts(config.sarvamApiKey));
  return chain.length ? new CachedTts(new FallbackTts(chain)) : noneTts;
}

/** @deprecated use ttsChain(); kept for scripts. */
export function pickTts(): TtsProvider {
  return ttsChain();
}
