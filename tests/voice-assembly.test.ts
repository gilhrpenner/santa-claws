import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Assembly } from "../src/voice/assembly";

const model = "assemblyai-stt-3-7-realtime-agent";
class FakeSocket {
  static OPEN = 1;
  static opened: FakeSocket[] = [];
  readyState = 1;
  bufferedAmount = 0;
  url: URL;
  controls: string[] = [];
  frames = 0;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number; reason: string }) => void;

  constructor(url: string) {
    this.url = new URL(url);
    FakeSocket.opened.push(this);
  }

  send(data: string | Int16Array) {
    if (typeof data === "string") this.controls.push(JSON.parse(data).type);
    else this.frames++;
  }

  receive(data: unknown) { this.onmessage?.({ data: JSON.stringify(data) }); }
  begin(duration = 600, mode = "manual", name = model) {
    this.receive({
      type: "Begin", expires_at: Date.now() / 1000 + duration, configuration: { mode, model: name },
    });
  }

  close(code = 1000, reason = "") {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

const latest = () => FakeSocket.opened.at(-1)!;
async function connect() {
  const handlers = { status: vi.fn(), message: vi.fn(), reset: vi.fn() };
  const token = vi.fn(async () => ({ ok: true as const, token: "fixture" }));
  const session = new Assembly(44100, token, handlers, { noContext: true, keyterms: true });
  session.start();
  await Promise.resolve();
  return { session, token, socket: latest(), ...handlers };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", new EventTarget());
  vi.stubGlobal("WebSocket", FakeSocket);
  FakeSocket.opened = [];
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

test("waits for the echoed mode and model before sending PCM and endpoint requests", async () => {
  const { session, socket, status, message } = await connect();
  expect(socket.url.origin + socket.url.pathname).toBe("wss://streaming.assemblyai.com/v3/ws");
  expect(Object.fromEntries(socket.url.searchParams)).toEqual({
    speech_model: model, mode: "manual", sample_rate: "44100", token: "fixture", encoding: "pcm_s16le",
    inactivity_timeout: "30", previous_context_n_turns: "0", keyterms_prompt: '["left","right","forward","back","grab"]',
  });
  session.send(new Int16Array(2205));
  expect(socket.frames).toBe(0);
  socket.begin();
  expect(status).toHaveBeenLastCalledWith("ready");
  session.send(new Int16Array(2205));
  session.send("ForceEndpoint");
  expect(socket.frames).toBe(1);
  const final = { type: "Turn", turn_order: 0, end_of_turn: true, transcript: "" };
  socket.receive(final);
  expect(message).toHaveBeenCalledTimes(1);
  session.stop();
  socket.receive(final);
  expect(message).toHaveBeenCalledTimes(1);
  expect(socket.controls).toEqual(["ForceEndpoint", "Terminate"]);
});

test.each([["balanced", model], ["manual", "other"]])("refuses bad Begin echoes", async (mode, name) => {
  const { socket, status } = await connect();
  socket.begin(600, mode, name);
  expect(status).toHaveBeenLastCalledWith("refused");
  expect(socket.controls).toEqual(["Terminate"]);
});

test("renews a short lease between turns only, and idles out after 45 seconds", async () => {
  const { session, status, socket, token } = await connect();
  socket.begin(160);
  session.setTurn(true);
  await vi.advanceTimersByTimeAsync(80000);
  expect(token).toHaveBeenCalledTimes(1);
  session.setTurn(false);
  await Promise.resolve();
  expect(socket.controls).toEqual(["Terminate"]);
  expect(token).toHaveBeenCalledTimes(2);
  latest().begin();
  await vi.advanceTimersByTimeAsync(45000);
  expect(latest().controls).toEqual(["Terminate"]);
  expect(status).toHaveBeenLastCalledWith("idle");
  session.setTurn(true);
  expect(token).toHaveBeenCalledTimes(3);
});

test("terminates on hide and pagehide, resumes once, and cancels pending token on stop", async () => {
  const { session, socket, token } = await connect();
  socket.begin();
  Object.defineProperty(document, "hidden", { value: true, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
  expect(socket.controls).toEqual(["Terminate"]);
  Object.defineProperty(document, "hidden", { value: false });
  document.dispatchEvent(new Event("visibilitychange"));
  await Promise.resolve();
  latest().begin();
  window.dispatchEvent(new Event("pagehide"));
  expect(latest().controls).toEqual(["Terminate"]);
  window.dispatchEvent(new Event("pageshow"));
  session.stop();
  await Promise.resolve();
  expect(token).toHaveBeenCalledTimes(3);
  expect(FakeSocket.opened).toHaveLength(2);
});

test("no credit, drops, and missing Begin leave a usable fallback status", async () => {
  const refused = await connect();
  refused.socket.receive({ type: "Error", error_code: 1008, error: "Insufficient funds" });
  expect(refused.status).toHaveBeenLastCalledWith("refused");
  const drop = await connect();
  drop.socket.begin();
  drop.socket.close(1006);
  expect(drop.status).toHaveBeenLastCalledWith("failed");
  const timeout = await connect();
  await vi.advanceTimersByTimeAsync(12000);
  expect(timeout.status).toHaveBeenLastCalledWith("failed");
});

test("only inactivity 3006 reconnects quietly, a protocol error goes to keys", async () => {
  const { socket, status, token } = await connect();
  socket.begin();
  socket.receive({ type: "Error", error_code: 3006, error: "Session terminated due to inactivity" });
  await Promise.resolve();
  expect(status).toHaveBeenLastCalledWith("reconnecting");
  latest().begin();
  latest().close(3006, "Invalid message");
  expect(status).toHaveBeenLastCalledWith("failed");
  expect(token).toHaveBeenCalledTimes(2);
});

test("lost sync switches to keys until the end of this turn", async () => {
  const { session, socket, status, token } = await connect();
  socket.begin();
  session.setTurn(true);
  session.resyncFailed();
  expect(status).toHaveBeenLastCalledWith("failed");
  expect(token).toHaveBeenCalledTimes(1);
  session.setTurn(false);
  expect(token).toHaveBeenCalledTimes(2);
});

test("an already idle session stays closed across a tab switch", async () => {
  const { socket, token } = await connect();
  socket.begin();
  await vi.advanceTimersByTimeAsync(45000);
  window.dispatchEvent(new Event("pagehide"));
  window.dispatchEvent(new Event("pageshow"));
  await Promise.resolve();
  expect(token).toHaveBeenCalledTimes(1);
});
