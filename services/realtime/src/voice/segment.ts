/**
 * Splits a reply that is still streaming from the model into speakable pieces,
 * so TTS can start on the first sentence while the rest is being generated.
 *
 * Policy: the first piece goes out as soon as a sentence ends (or, for a long
 * opening clause, at a comma, unless the caller needs whole sentences).
 * Everything after it goes out as one piece when
 * the reply is complete. At most two TTS requests per reply keeps prosody
 * natural and stays inside provider rate limits.
 */
const SENTENCE_END = /[।॥?!.](?=\s)|\n/g;
const CLAUSE_END = /[,;:](?=\s)/g;
const MIN_CLAUSE_CHARS = 12;
const LONG_OPENING_CHARS = 60;

export class SayStreamer {
  private emitted = 0;
  private pieces = 0;

  constructor(
    private readonly emit: (piece: string, prefix: string) => void,
    private readonly opts: { sentenceOnly?: boolean } = {},
  ) {}

  /** Feed the full `say` text so far; `closed` once the string is complete. */
  update(text: string, closed: boolean) {
    if (this.pieces === 0 && !closed) {
      const cut = firstCut(text, this.opts.sentenceOnly);
      if (cut > 0) this.out(text, cut);
      return;
    }
    if (closed && this.emitted < text.length) this.out(text, text.length);
  }

  get started() {
    return this.pieces > 0;
  }

  private out(text: string, end: number) {
    const piece = text.slice(this.emitted, end).trim();
    this.emitted = end;
    if (!piece) return;
    this.pieces++;
    this.emit(piece, text.slice(0, end).trim());
  }
}

/** Index just past the first complete sentence (or long clause), or 0. */
export function firstCut(text: string, sentenceOnly = false): number {
  SENTENCE_END.lastIndex = 0;
  const m = SENTENCE_END.exec(text);
  if (m && /\p{L}/u.test(text.slice(0, m.index))) return m.index + m[0].length;
  if (!sentenceOnly && text.length >= LONG_OPENING_CHARS) {
    let cut = 0;
    CLAUSE_END.lastIndex = 0;
    for (let c = CLAUSE_END.exec(text); c && !cut; c = CLAUSE_END.exec(text)) if (c.index >= MIN_CLAUSE_CHARS) cut = c.index + 1;
    return cut;
  }
  return 0;
}
