import { sculptRaw } from "./sculptCore";
import { buildRecipe, type SculptureName } from "./sculptRecipes";

type Job = { names: SculptureName[]; fine: boolean };

self.onmessage = ({ data }: MessageEvent<Job>) => {
  const results: {
    key: string;
    position: Float32Array<ArrayBuffer>;
    normal: Float32Array<ArrayBuffer>;
    color: Float32Array<ArrayBuffer>;
    index: Uint32Array<ArrayBuffer>;
  }[] = [];
  const transfer: ArrayBuffer[] = [];
  for (const name of data.names) {
    const { key, lumps, options } = buildRecipe(name, data.fine);
    const raw = sculptRaw(lumps, options);
    results.push({ key, ...raw });
    transfer.push(raw.position.buffer, raw.normal.buffer, raw.color.buffer, raw.index.buffer);
  }
  self.postMessage(results, { transfer });
};
