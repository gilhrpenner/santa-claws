import { createFramer } from "./frames";

// AudioWorkletGlobalScope is separate from the DOM and Web Worker libraries.
declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

class VoiceProcessor extends AudioWorkletProcessor {
  private newFramer = () => createFramer(sampleRate, reading => {
    this.port.postMessage(reading, typeof reading === "number" ? [] : [reading.buffer]);
  });
  private push = this.newFramer();
  private silence = new Float32Array(128);

  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      // Discard any partial PCM frame that straddles a game-turn boundary.
      this.push = this.newFramer();
      this.port.postMessage(data);
    };
  }

  process(inputs: Float32Array[][]) {
    // Firefox can present an empty input bus when a stream goes silent.
    this.push(inputs[0]?.[0] ?? this.silence);
    return true;
  }
}

registerProcessor("santa-voice", VoiceProcessor);
