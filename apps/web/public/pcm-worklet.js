/*
 * Microphone capture for the realtime service. Runs at the device's native
 * sample rate, downsamples to 16 kHz, converts Float32 to Int16 LE and posts
 * 40 ms frames (640 samples, 1280 bytes). Also posts an RMS level about
 * every 40 ms so the UI can show that it hears the cook.
 */
class SvaadPCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.frame = new Int16Array(640);
    this.offset = 0;
    this.pos = 0; // fractional read position into the incoming stream
    this.acc = 0;
    this.count = 0;
    this.sum = 0;
    this.prev = 0;
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    // Box-filter downsample: average the samples that fall into each output slot.
    for (let i = 0; i < input.length; i++) {
      const s = input[i];
      this.sum += s * s;
      this.acc += s;
      this.count++;
      this.pos += 1;
      if (this.pos >= this.ratio) {
        this.pos -= this.ratio;
        const v = Math.max(-1, Math.min(1, this.acc / this.count));
        this.acc = 0;
        this.count = 0;
        this.frame[this.offset++] = v < 0 ? v * 32768 : v * 32767;
        if (this.offset === this.frame.length) {
          const level = Math.sqrt(this.sum / (this.frame.length * this.ratio));
          this.sum = 0;
          this.port.postMessage({ pcm: this.frame.buffer, level }, [this.frame.buffer]);
          this.frame = new Int16Array(640);
          this.offset = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("svaad-pcm", SvaadPCM);
