import { config } from "../config";
import { GnaniStt, GnaniTts } from "./gnani";
import { SarvamStt, SarvamTts } from "./sarvam";
import type { SttProvider, TtsProvider } from "./types";

/** Provider that never produces audio; the session then runs text-only. */
export const noneTts: TtsProvider = { name: "none", synthesize: async () => {} };

export function pickStt(): SttProvider | null {
  const p = config.sttProvider;
  if ((p === "auto" || p === "gnani") && config.gnaniApiKey) return new GnaniStt(config.gnaniApiKey);
  if ((p === "auto" || p === "sarvam") && config.sarvamApiKey) return new SarvamStt(config.sarvamApiKey);
  return null;
}

export function pickTts(): TtsProvider {
  const p = config.ttsProvider;
  if ((p === "auto" || p === "gnani") && config.gnaniApiKey) return new GnaniTts(config.gnaniApiKey);
  if ((p === "auto" || p === "sarvam") && config.sarvamApiKey) return new SarvamTts(config.sarvamApiKey);
  return noneTts;
}

/** Fallback chain: if the primary TTS fails, try the next one. */
export class FallbackTts implements TtsProvider {
  constructor(private readonly chain: TtsProvider[]) {}
  get name() {
    return this.chain[0]?.name ?? "none";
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

export function ttsChain(): TtsProvider {
  const chain: TtsProvider[] = [];
  if (config.gnaniApiKey && config.ttsProvider !== "sarvam" && config.ttsProvider !== "none") chain.push(new GnaniTts(config.gnaniApiKey));
  if (config.sarvamApiKey && config.ttsProvider !== "gnani" && config.ttsProvider !== "none") chain.push(new SarvamTts(config.sarvamApiKey));
  return chain.length ? new FallbackTts(chain) : noneTts;
}
