import { Mixer } from "./mixer";

const preference = "santa-claws.muted";

function readMuted() {
  try {
    return localStorage.getItem(preference) === "1";
  } catch {
    return false;
  }
}

// Only the game output context is owned here. Never enumerate, suspend or
// connect to a microphone, MediaStream or the voice controller's context.
class Session {
  muted = readMuted();
  private context?: AudioContext;
  private output?: Mixer;
  private hidden = false;
  revision = 0;

  get mixer() {
    if (!this.hidden && !document.hidden && !this.muted) return this.output;
  }

  // A gesture may schedule a demo tap during the initial resume. The live
  // game must never queue a backlog while iOS is waiting for another tap.
  get running() {
    if (this.context?.state === "running") return this.mixer;
  }

  toggle() {
    this.muted = !this.muted;
    try {
      localStorage.setItem(preference, this.muted ? "1" : "0");
    } catch {
      // The preference still lasts through screen changes on this page.
    }
    if (this.muted) this.close();
    else this.unlock();
    return this.muted;
  }

  private resume = () => {
    if (!this.mixer || !this.context || this.context.state === "running") return;
    // iOS can require a fresh gesture after an interruption. Keep the
    // gesture listener installed even after the first successful resume.
    void this.context.resume().catch(() => {});
  };

  private unlock = () => {
    if (this.muted || this.hidden || document.hidden) return;
    if (!this.context || this.context.state === "closed") {
      try {
        const context = new AudioContext();
        this.context = context;
        this.output = new Mixer(context);
        context.onstatechange = () => {
          if (context.state === "running" || context.state === "closed") return;
          this.output?.clear();
          this.revision++;
          this.resume();
        };
        // Prime the hardware synchronously inside the gesture on Safari.
        const prime = context.createBufferSource();
        prime.buffer = context.createBuffer(1, 1, context.sampleRate);
        prime.connect(context.destination);
        prime.onended = () => prime.disconnect();
        prime.start();
      } catch {
        this.close();
      }
    }
    this.resume();
  };

  private visibility = (event: Event) => {
    this.hidden = document.hidden || event.type === "pagehide";
    if (this.hidden) {
      this.revision++;
      this.output?.clear();
      void this.context?.suspend().catch(() => {});
    } else this.resume();
  };

  private close() {
    this.revision++;
    this.output?.dispose();
    this.output = undefined;
    if (this.context) {
      this.context.onstatechange = null;
      void this.context.close().catch(() => {});
      this.context = undefined;
    }
  }

  listen() {
    this.hidden = document.hidden;
    const gestures = ["keydown", "pointerup", "touchend", "click"];
    for (const event of gestures) window.addEventListener(event, this.unlock, true);
    document.addEventListener("visibilitychange", this.visibility);
    window.addEventListener("pagehide", this.visibility);
    window.addEventListener("pageshow", this.visibility);
    return () => {
      for (const event of gestures) window.removeEventListener(event, this.unlock, true);
      document.removeEventListener("visibilitychange", this.visibility);
      window.removeEventListener("pagehide", this.visibility);
      window.removeEventListener("pageshow", this.visibility);
      this.close();
    };
  }
}

export const sound = new Session();
