/** Each level is a 40ms echo-cancelled mic frame. Ignore isolated clinks.
 * The server's speech_start can also stop a reply for a quieter voice. */
export class GuideInterrupt {
  private floor = 0.004;
  private frames = 0;

  sample(level: number, playing: boolean) {
    if (!playing) {
      this.floor = this.floor * 0.96 + Math.min(level, 0.025) * 0.04;
      this.frames = 0;
      return false;
    }
    this.frames = level > Math.max(0.022, this.floor * 3) ? this.frames + 1 : 0;
    return this.frames === 3;
  }
}
