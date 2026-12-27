type Name = "Santa" | "Grinch";
type Download = { bytes: Promise<ArrayBuffer>; /** How much has arrived, from 0 to 1. */ share: number };

const packed: Partial<Record<Name, string>> = import.meta.env.PACKED_MODELS ?? {};
const ahead = new Map<Name, Download>();

async function read(url: string, unpack: boolean, download: Download) {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error("No model");
  const total = Number(response.headers.get("content-length"));
  let loaded = 0;
  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, out) {
        loaded += chunk.length;
        if (total > 0) download.share = Math.min(1, loaded / total);
        out.enqueue(chunk);
      },
    }),
  );
  return new Response(unpack ? body.pipeThrough(new DecompressionStream("gzip")) : body).arrayBuffer();
}

export function start(name: Name, small = packed[name]): Download {
  const download = { share: 0 } as Download;
  const original = () => read(`${import.meta.env.BASE_URL}${name}.glb`, false, download);
  // The original also covers old browsers, and tabs that outlive a deploy.
  download.bytes =
    small && typeof DecompressionStream === "function"
      ? read(import.meta.env.BASE_URL + small, true, download).catch(original)
      : original();
  return download;
}

/** Starts a download before the scene that needs it exists. Doesn't load Three. */
export function preloadModel(name: Name) {
  const download = start(name);
  // The scene reports a failure once it opens the model.
  download.bytes.catch(() => {});
  ahead.set(name, download);
}

/** A model file. Takes over the early download if there is one. */
export function openModel(name: Name): Download {
  const download = ahead.get(name) ?? start(name);
  ahead.delete(name);
  return download;
}
