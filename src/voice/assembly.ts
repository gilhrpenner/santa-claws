import type { VoiceStatus } from "../../shared/contract";
import type { TurnMessage } from "./matcher";
import { spoken } from "./words";

const MODEL = "assemblyai-stt-3-7-realtime-agent";
const TERMINATE = JSON.stringify({ type: "Terminate" });
const FORCE = JSON.stringify({ type: "ForceEndpoint" });
export type GetToken = () => Promise<{ ok: true; token: string } | { ok: false; reason: string }>;
export type RecognitionOptions = { keyterms?: boolean; noContext?: boolean };
type Handlers = {
  status: (status: VoiceStatus) => void;
  reset: (socket: number) => void;
  message: (socket: number, turn: TurnMessage) => void;
};

function terminate(socket: WebSocket) {
  // Let the service flush the session, ignoring all in-flight turns.
  socket.onclose = socket.onerror = socket.onmessage = null;
  if (socket.readyState === WebSocket.OPEN) {
    try {
      socket.send(TERMINATE);
      const fallback = setTimeout(() => socket.close(), 1500);
      socket.onclose = () => clearTimeout(fallback);
      return;
    } catch { /* Already closing. */ }
  }
  socket.close();
}

export class Assembly {
  private generation = 0;
  private ws?: WebSocket;
  private timer?: ReturnType<typeof setTimeout>;
  private idle?: ReturnType<typeof setTimeout>;
  private expires = 0;
  private inTurn = false;
  private paused = false;
  private resumeOnShow = false;
  private retryAfterTurn = false;
  private lastInactivity = -Infinity;
  private rate: number;
  private token: GetToken;
  private handlers: Handlers;
  private options: RecognitionOptions;

  constructor(rate: number, token: GetToken, handlers: Handlers, options: RecognitionOptions = {}) {
    this.rate = rate;
    this.token = token;
    this.handlers = handlers;
    this.options = options;
  }

  get ready() { return this.expires > 0; }
  get waitingForTurnEnd() { return this.retryAfterTurn; }

  start() {
    document.addEventListener("visibilitychange", this.visibility);
    window.addEventListener("pagehide", this.hide);
    window.addEventListener("pageshow", this.visibility);
    if (document.hidden) {
      this.resumeOnShow = true;
      this.hide();
    }
    else void this.connect("connecting");
  }

  private hide = () => {
    if (this.paused) return;
    this.resumeOnShow ||= !!this.timer;
    this.paused = true;
    this.disconnect();
    this.handlers.status("idle");
  };

  private visibility = () => {
    if (document.hidden) this.hide();
    else if (this.paused) {
      this.paused = false;
      if (this.resumeOnShow && !this.retryAfterTurn) void this.connect("reconnecting");
      this.resumeOnShow = false;
    }
  };

  private disconnect() {
    clearTimeout(this.timer);
    this.timer = undefined;
    clearTimeout(this.idle);
    this.expires = 0;
    if (this.ws) terminate(this.ws);
    this.ws = undefined;
    this.handlers.reset(++this.generation);
  }

  stop() {
    document.removeEventListener("visibilitychange", this.visibility);
    window.removeEventListener("pagehide", this.hide);
    window.removeEventListener("pageshow", this.visibility);
    this.disconnect();
  }

  private fail(status: "refused" | "failed") {
    this.stop();
    this.handlers.status(status);
  }

  // An undrainable endpoint queue can no longer deliver commands reliably.
  resyncFailed() {
    this.disconnect();
    this.retryAfterTurn = true;
    this.handlers.status("failed");
    if (!this.inTurn) this.setTurn(false);
  }

  private closed(code: number, reason: string) {
    if (code === 3006 && /inactivity/i.test(reason) && Date.now() - this.lastInactivity > 30000) {
      this.lastInactivity = Date.now();
      void this.connect("reconnecting");
    } else this.fail(code === 1008 ? "refused" : "failed");
  }

  private async connect(status: "connecting" | "reconnecting") {
    this.disconnect();
    const id = this.generation;
    this.handlers.status(status);
    this.timer = setTimeout(() => this.fail("failed"), 12000);
    try {
      const result = await this.token();
      if (id !== this.generation) return;
      if (!result.ok || !result.token) return this.fail("refused");
      const params = new URLSearchParams({
        token: result.token,
        speech_model: MODEL,
        mode: "manual",
        sample_rate: String(this.rate),
        encoding: "pcm_s16le",
        inactivity_timeout: "30",
      });
      if (this.options.keyterms ?? true) params.set("keyterms_prompt", JSON.stringify(Object.values(spoken)));
      if (this.options.noContext) params.set("previous_context_n_turns", "0");
      const ws = new WebSocket("wss://streaming.assemblyai.com/v3/ws?" + params);
      this.ws = ws;
      ws.onclose = event => this.closed(event.code, event.reason);
      ws.onerror = () => this.fail("failed");
      ws.onmessage = event => {
        if (id !== this.generation) return;
        let msg;
        try { msg = JSON.parse(event.data); } catch { return this.fail("failed"); }
        if (msg?.type === "Error") return this.closed(msg.error_code, msg.error);
        if (msg?.type === "Begin") {
          if (this.ready || msg.configuration?.model !== MODEL || msg.configuration?.mode !== "manual" ||
              !Number.isFinite(msg.expires_at) || msg.expires_at * 1000 <= Date.now()) return this.fail("refused");
          clearTimeout(this.timer);
          this.expires = Math.min(Date.now() + 600000, msg.expires_at * 1000);
          this.timer = setTimeout(() => this.fail("failed"), this.expires - Date.now());
          this.setIdle();
          this.handlers.status("ready");
        } else if (msg?.type === "Turn" && this.ready && Number.isSafeInteger(msg.turn_order) &&
                   typeof msg.end_of_turn === "boolean" && typeof msg.transcript === "string") {
          this.handlers.message(id, msg);
        } else if (!this.ready || !["Heartbeat", "SpeechStarted"].includes(msg?.type)) {
          this.fail("failed");
        }
      };
    } catch {
      if (id === this.generation) this.fail("failed");
    }
  }

  private setIdle() {
    clearTimeout(this.idle);
    if (!this.inTurn && this.ready) {
      this.idle = setTimeout(() => {
        this.disconnect();
        this.handlers.status("idle");
      }, 45000);
    }
  }

  setTurn(active: boolean) {
    const between = !this.inTurn || !active;
    this.inTurn = active;
    if (this.paused) {
      if (active) this.resumeOnShow = true;
      if (!active) this.retryAfterTurn = false;
      return;
    }
    if (between && (this.retryAfterTurn || (this.ready && this.expires - Date.now() < 90000))) {
      this.retryAfterTurn = false;
      void this.connect("reconnecting");
    } else if (active && !this.ws && !this.retryAfterTurn && !this.timer) {
      void this.connect("reconnecting");
    } else this.setIdle();
  }

  send(frame: Int16Array<ArrayBuffer> | "ForceEndpoint") {
    if (!this.ready || !this.ws) return;
    try {
      if (this.ws.readyState !== WebSocket.OPEN || this.ws.bufferedAmount > this.rate * 2) {
        return this.fail("failed");
      }
      this.ws.send(frame === "ForceEndpoint" ? FORCE : frame);
    } catch {
      this.fail("failed");
    }
  }
}
