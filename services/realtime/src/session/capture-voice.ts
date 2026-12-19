const CAPTURE_QUIET_MS = 800;
const FINAL_TIMEOUT_MS = 1800;

/** One capture turn can span several STT endpoints. Wait for quiet and for their finals. */
export class CaptureVoice {
  private active = false;
  private quietAt = 0;
  private finalsDue: number[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private waiters: (() => void)[] = [];

  constructor(
    private readonly onQuiet: () => void,
    private readonly now = () => performance.now(),
    private readonly onMissingEndpoint: () => void = () => {},
  ) {}

  get busy() {
    return this.active || this.timer != null;
  }

  // A complete transcript is safe to reason over while we still hold audio.
  get resolved() {
    return !this.active && !this.finalsDue.length;
  }

  waitQuiet(): Promise<void> {
    return this.busy ? new Promise((resolve) => this.waiters.push(resolve)) : Promise.resolve();
  }

  start() {
    this.active = true;
    this.update();
  }

  end(endpointSilenceMs: number) {
    this.active = false;
    this.quietAt = this.now() + Math.max(0, CAPTURE_QUIET_MS - endpointSilenceMs);
    this.finalsDue.push(this.now() + FINAL_TIMEOUT_MS);
    this.update();
  }

  final(hasWords = false) {
    // A new onset suspends the quiet timer, so expire older waits here too.
    const now = this.now();
    this.finalsDue = this.finalsDue.filter((deadline) => deadline > now);
    // An older segment can finalize while the cook is speaking again.
    if (this.finalsDue.length) this.finalsDue.shift();
    else if (this.active) {
      // A final, including an empty or echo result, can arrive without processing.
      // Only release this onset if no older endpoint was waiting for that final.
      this.active = false;
      this.quietAt = this.now() + CAPTURE_QUIET_MS;
      this.onMissingEndpoint();
    } else if (hasWords && this.quietAt === 0) {
      // An isolated final with no endpoint gives us no earlier timestamp.
      this.quietAt = this.now() + CAPTURE_QUIET_MS;
    }
    this.update();
  }

  reset() {
    this.clear(0);
  }

  disconnect() {
    this.clear(this.now() + CAPTURE_QUIET_MS);
  }

  private clear(quietAt: number) {
    this.active = false;
    this.quietAt = quietAt;
    this.finalsDue = [];
    this.update();
  }

  private update() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const now = this.now();
    if (this.active) return;
    this.finalsDue = this.finalsDue.filter((deadline) => deadline > now);
    const next = Math.max(this.quietAt, this.finalsDue.at(-1) ?? 0);
    if (next > now) {
      this.timer = setTimeout(() => this.update(), next - now);
      return;
    }
    this.quietAt = 0;
    for (const resolve of this.waiters.splice(0)) resolve();
    this.onQuiet();
  }
}
