type Env = { ASSETS: { fetch(request: Request): Promise<Response> } };

/**
 * Cloudflare serves every existing file and page visit without running this. It only answers
 * requests that match no file. A missing file must not get the page: public/_headers would let
 * browsers keep it under that file's name for a year.
 */
export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (/\.\w+$/.test(url.pathname))
      return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
    return env.ASSETS.fetch(new Request(new URL("/", url), request));
  },
};
