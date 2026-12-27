// Shared by the AudioWorklet and the offline player. The two clocks run
// independently, including when neither boundary falls on a render quantum.
export const STEP_MS = 20;
export const FRAME_MS = 50;
export type Reading = number | Int16Array<ArrayBuffer>;

export function createFramer(rate: number, emit: (reading: Reading) => void) {
  let samples = 0;
  let energy = 0;
  let stepStart = 0;
  let steps = 1;
  let stepEnd = Math.round(rate * STEP_MS / 1000);
  let frames = 1;
  let frame = new Int16Array(Math.round(rate * FRAME_MS / 1000));
  let offset = 0;

  return (input: Float32Array) => {
    for (const sample of input) {
      frame[offset++] = Math.min(32767, Math.max(-32768, Math.round(sample * 32768)));
      energy += sample * sample;
      samples++;
      if (offset === frame.length) {
        emit(frame);
        frame = new Int16Array(Math.round(++frames * rate * FRAME_MS / 1000) - samples);
        offset = 0;
      }
      if (samples === stepEnd) {
        emit(10 * Math.log10(Math.max(1e-10, energy / (samples - stepStart))));
        energy = 0;
        stepStart = samples;
        stepEnd = Math.round(++steps * rate * STEP_MS / 1000);
      }
    }
  };
}

// Keep only unsent real frames. Never replay a previous yell into a new one.
export class AudioGate {
  private preRoll: Int16Array<ArrayBuffer>[] = [];
  private muted = true;
  private zeros = new Int16Array(0);

  frame(input: Int16Array<ArrayBuffer>, listening: boolean, betweenYells = true) {
    if (!this.muted && listening) return input;
    if (listening && betweenYells) {
      this.preRoll.push(input);
      if (this.preRoll.length > 150 / FRAME_MS) this.preRoll.shift();
    }
    if (this.zeros.length !== input.length) this.zeros = new Int16Array(input.length);
    return this.zeros;
  }

  silence(on: boolean) {
    this.muted = on;
    const before = this.preRoll;
    this.preRoll = [];
    return on ? [] : before;
  }
}
