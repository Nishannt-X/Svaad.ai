export async function microphone(send: (chunk: ArrayBuffer) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    video: false,
  });
  const context = new AudioContext({ sampleRate: 16000 });
  const stop = () => {
    stream.getTracks().forEach((t) => t.stop());
    void context.close();
  };
  try {
    await context.audioWorklet.addModule("/pcm-worklet.js");
    const capture = new AudioWorkletNode(context, "kitchen-pcm");
    capture.port.onmessage = (e) => send(e.data);
    const mute = context.createGain();
    mute.gain.value = 0;
    context
      .createMediaStreamSource(stream)
      .connect(capture)
      .connect(mute)
      .connect(context.destination);
    await context.resume();
    return stop;
  } catch (e) {
    stop();
    throw e;
  }
}
export class Playback {
  private ctx = new AudioContext();
  private tail = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private generation = 0;
  private queue = Promise.resolve();
  play(data: string, encoding: string, rate: number, done: () => void) {
    const generation = this.generation;
    this.queue = this.queue
      .then(async () => {
        if (generation !== this.generation) return;
        const bytes = Uint8Array.from(atob(data), (x) => x.charCodeAt(0));
        let audio: AudioBuffer;
        if (encoding === "pcm_s16le") {
          const ints = new Int16Array(
            bytes.buffer,
            0,
            Math.floor(bytes.length / 2),
          );
          audio = this.ctx.createBuffer(1, ints.length, rate);
          audio
            .getChannelData(0)
            .set(Float32Array.from(ints, (x) => x / 32768));
        } else audio = await this.ctx.decodeAudioData(bytes.buffer);
        if (generation !== this.generation) return;
        const src = this.ctx.createBufferSource();
        src.buffer = audio;
        src.connect(this.ctx.destination);
        this.sources.add(src);
        src.onended = () => {
          this.sources.delete(src);
          if (!this.sources.size && generation === this.generation) done();
        };
        this.tail = Math.max(this.tail, this.ctx.currentTime);
        src.start(this.tail);
        this.tail += audio.duration;
      })
      .catch(() => done());
  }
  stop() {
    this.generation++;
    this.sources.forEach((s) => s.stop());
    this.sources.clear();
    this.tail = 0;
  }
  close() {
    this.stop();
    void this.ctx.close();
  }
}
export function speak(text: string, lang: string) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const speech = new SpeechSynthesisUtterance(text);
  speech.lang = lang === "hi" ? "hi-IN" : "en-IN";
  window.speechSynthesis.speak(speech);
}
