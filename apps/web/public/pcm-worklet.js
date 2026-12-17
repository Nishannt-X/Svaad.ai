/* AudioContext runs at the protocol sample rate. Batch 40 ms per frame. */
class KitchenPCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Int16Array(640);
    this.offset = 0;
  }
  process(inputs) {
    const samples = inputs[0]?.[0];
    if (samples)
      for (const n of samples) {
        this.frame[this.offset++] =
          Math.max(-1, Math.min(1, n)) * (n < 0 ? 32768 : 32767);
        if (this.offset === this.frame.length) {
          this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
          this.frame = new Int16Array(640);
          this.offset = 0;
        }
      }
    return true;
  }
}
registerProcessor("kitchen-pcm", KitchenPCM);
