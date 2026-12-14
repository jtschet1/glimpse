// Main-process side of the local speech models. Speech recognition and the
// voice each get their own process so listening never waits on talking.
import { app, utilityProcess, type UtilityProcess } from "electron";
import { join } from "node:path";
import workerPath from "./speech-worker?modulePath";

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

class ModelWorker {
  private proc: UtilityProcess | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private loading: Promise<void> | null = null;
  private disposed = false;
  progress = 0;

  constructor(
    private role: "stt" | "tts",
    private onProgress: () => void,
  ) {}

  private process(): UtilityProcess {
    if (this.proc) return this.proc;
    const proc = utilityProcess.fork(workerPath, [this.role, join(app.getPath("userData"), "models")], {
      serviceName: `Glimpse ${this.role === "stt" ? "listening" : "voice"}`,
      stdio: "inherit",
    });
    proc.on("message", (msg: any) => {
      if (msg.type === "progress") {
        this.progress = msg.value;
        this.onProgress();
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.type === "error") p.reject(new Error(msg.message));
      else p.resolve(msg);
    });
    proc.on("exit", (code) => {
      // Crashed (or was stopped): fail what was waiting; the next request starts a new one.
      for (const p of this.pending.values()) p.reject(new Error(`speech process exited (${code})`));
      this.pending.clear();
      this.proc = null;
      this.loading = null;
      this.progress = 0;
    });
    this.proc = proc;
    return proc;
  }

  request<T>(msg: Record<string, unknown>): Promise<T> {
    if (this.disposed) return Promise.reject(new Error("shutting down"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.process().postMessage({ ...msg, id });
    });
  }

  load(): Promise<void> {
    if (!this.loading) {
      const loading = this.request<void>({ type: "load" }).then(() => {
        this.progress = 1;
      });
      this.loading = loading;
      loading.catch(() => {
        if (this.loading === loading) this.loading = null; // allow retry
      });
    }
    return this.loading;
  }

  terminate() {
    this.disposed = true;
    this.proc?.kill();
  }
}

export class Speech {
  private stt: ModelWorker;
  private tts: ModelWorker;

  constructor(onProgress: (value: number) => void) {
    // Rough weights: the voice model is about 4x the size of the recognizer.
    const report = () => onProgress(0.2 * this.stt.progress + 0.8 * this.tts.progress);
    this.stt = new ModelWorker("stt", report);
    this.tts = new ModelWorker("tts", report);
  }

  ready(): Promise<void> {
    return Promise.all([this.stt.load(), this.tts.load()]).then(() => undefined);
  }

  async transcribe(audio: Float32Array): Promise<string> {
    await this.stt.load();
    const r = await this.stt.request<{ text: string }>({ type: "transcribe", audio });
    return r.text;
  }

  async synthesize(text: string, voice: string, speed: number): Promise<{ samples: Float32Array; sampleRate: number }> {
    await this.tts.load();
    return this.tts.request({ type: "synthesize", text, voice, speed });
  }

  dispose() {
    this.stt.terminate();
    this.tts.terminate();
  }
}
