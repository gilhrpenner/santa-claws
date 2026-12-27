// The demo exports uncompressed 16-bit mono WAV. No names or other metadata.
export function wav(frames: Int16Array<ArrayBuffer>[], rate: number) {
  const bytes = frames.reduce((size, frame) => size + frame.byteLength, 0);
  const header = new DataView(new ArrayBuffer(44));
  const tag = (offset: number, name: string) => {
    for (let i = 0; i < name.length; i++) header.setUint8(offset + i, name.charCodeAt(i));
  };
  tag(0, "RIFF");
  header.setUint32(4, bytes + 36, true);
  tag(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  tag(36, "data");
  header.setUint32(40, bytes, true);
  return new Blob([header, ...frames], { type: "audio/wav" });
}

export function decodeWav(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  const invalid = new Error("Expected a PCM16 mono or stereo WAV file.");
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw invalid;
  let channels = 0, rate = 0;
  for (let i = 12; i + 8 <= bytes.length;) {
    const len = view.getUint32(i + 4, true);
    const start = i + 8;
    if (start + len > bytes.length) throw invalid;
    if (tag(i) === "fmt ") {
      if (len < 16 || view.getUint16(start, true) !== 1 || view.getUint16(start + 14, true) !== 16) throw invalid;
      channels = view.getUint16(start + 2, true);
      rate = view.getUint32(start + 4, true);
      if (![1, 2].includes(channels) || rate < 8000 || rate > 96000) throw invalid;
    }
    if (tag(i) === "data") {
      if (!channels || len % (channels * 2) !== 0) throw invalid;
      const samples = new Float32Array(len / (channels * 2));
      for (let n = 0; n < samples.length; n++) {
        const pos = start + n * channels * 2;
        const left = view.getInt16(pos, true);
        samples[n] = channels === 1 ? left / 32768 : (left + view.getInt16(pos + 2, true)) / 65536;
      }
      return { samples, rate };
    }
    i = start + len + (len & 1);
  }
  throw invalid;
}
