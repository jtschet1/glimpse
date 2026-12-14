// What every AI provider adapter shares: the turn interface the main process
// uses, and the helpers that turn a streamed reply into speech, marks and text.
import type { Screenshot } from "./capture";
import type { CopyText, Effort } from "../shared/types";

/** A mark as the model sent it, in screenshot pixels. */
export interface RawMark {
  type: "arrow" | "box" | "circle";
  x: number;
  y: number;
  width?: number;
  height?: number;
  radius?: number;
  label?: string;
}

export interface TurnHandlers {
  /** A complete sentence that is ready to be spoken. */
  onSentence: (text: string) => void;
  onMarks: (marks: RawMark[]) => void;
  /** Text to show in the copy box. */
  onCopy: (copy: CopyText) => void;
}

export type TurnResult =
  | { kind: "done"; spoke: boolean }
  | { kind: "aborted" }
  | { kind: "refused" }
  | { kind: "error"; reason: "setup" | "offline" | "unreachable" | "busy" | "other"; detail: string };

/** One conversation with one provider and model. */
export interface Brain {
  /** Runs one turn. `note` is extra context, e.g. that the last reply was cut off. */
  ask(said: string, shot: Screenshot | "off" | null, effort: Effort, handlers: TurnHandlers, note?: string): Promise<TurnResult>;
  /** Stops the reply being generated, if any. */
  abort(): void;
  /** Forgets the conversation. */
  reset(): void;
  /** Checks the settings without running a turn, for the settings window. */
  testConnection(): Promise<{ ok: boolean; message: string }>;
}

// Start fresh after a long pause, or once the history gets long.
export const IDLE_RESET_MS = 15 * 60 * 1000;
export const MAX_TURNS = 30;

/** The line describing this turn's screenshot (or its absence) for the model. */
export function screenshotLine(shot: Screenshot | "off" | null, coords: "pixels" | "normalized"): string {
  if (shot === "off") {
    return "(No screenshot: they have turned screen sharing off, so you can't see their screen. If you need to see it, say so in a few words: they can tap the Screen button.)";
  }
  if (!shot) return "(No screenshot this turn: the screen could not be captured.)";
  return coords === "pixels" ? `Screenshot: ${shot.width} x ${shot.height} pixels.` : "Screenshot attached (coordinates on the 0 to 1000 scale).";
}

/** Converts marks given on a 0 to 1000 scale into screenshot pixels. */
export function fromNormalized(input: unknown, width: number, height: number): unknown {
  if (!Array.isArray(input)) return input;
  const sx = (v: unknown) => (typeof v === "number" ? (v * width) / 1000 : v);
  const sy = (v: unknown) => (typeof v === "number" ? (v * height) / 1000 : v);
  return input.map((m) => {
    if (!m || typeof m !== "object") return m;
    const r = m as Record<string, unknown>;
    return { ...r, x: sx(r.x), y: sy(r.y), width: sx(r.width), height: sy(r.height), radius: sx(r.radius) };
  });
}

/**
 * Feeds a growing "say" string to a sentence splitter, so the voice can start
 * before the reply is complete. `feed` takes the whole string so far.
 */
export class SayStreamer {
  private splitter = new SentenceSplitter();
  private fed = "";
  spoke = false;
  constructor(private onSentence: (s: string) => void) {}
  feed(say: unknown) {
    // The partial-JSON snapshot only ever grows; skip any that doesn't extend what we fed.
    if (typeof say !== "string" || !say.startsWith(this.fed) || say.length === this.fed.length) return;
    this.speak(this.splitter.push(say.slice(this.fed.length)));
    this.fed = say;
  }
  finish(say?: unknown) {
    if (say !== undefined) this.feed(say);
    this.speak([this.splitter.flush()]);
  }
  restart() {
    this.splitter = new SentenceSplitter();
    this.fed = "";
  }
  private speak(sentences: (string | null)[]) {
    for (const s of sentences) {
      const clean = s ? speakable(s) : "";
      if (clean) {
        this.spoke = true;
        this.onSentence(clean);
      }
    }
  }
}

/**
 * Reads the "say" value out of a JSON object that is still being written, e.g.
 * '{"say": "Click the blue but' gives 'Click the blue but'. Returns undefined
 * until the value has started.
 */
export function partialSay(json: string): string | undefined {
  const m = /"say"\s*:\s*"/.exec(json);
  if (!m) return undefined;
  let out = "";
  for (let i = m.index + m[0].length; i < json.length; i++) {
    const c = json[i];
    if (c === '"') break;
    if (c !== "\\") {
      out += c;
      continue;
    }
    const e = json[i + 1];
    if (e === undefined) break; // escape not finished yet
    if (e === "u") {
      const hex = json.slice(i + 2, i + 6);
      if (hex.length < 4) break;
      out += String.fromCharCode(parseInt(hex, 16));
      i += 5;
      continue;
    }
    out += ({ n: "\n", t: "\t", r: "", b: "", f: "" } as Record<string, string>)[e] ?? e;
    i++;
  }
  return out;
}

/** Splits streamed text into speakable sentences. */
export class SentenceSplitter {
  private buf = "";
  push(text: string): string[] {
    this.buf += text;
    const out: string[] = [];
    for (;;) {
      const m = /[.!?…]+["')\]]*\s+/.exec(this.buf);
      if (m) {
        out.push(this.buf.slice(0, m.index + m[0].length).trim());
        this.buf = this.buf.slice(m.index + m[0].length);
        continue;
      }
      // A long run without a sentence end: break at a comma so the voice can start.
      if (this.buf.length > 160) {
        const cut = this.buf.lastIndexOf(", ", 140);
        if (cut > 40) {
          out.push(this.buf.slice(0, cut + 1).trim());
          this.buf = this.buf.slice(cut + 2);
          continue;
        }
      }
      return out.filter(Boolean);
    }
  }
  flush(): string | null {
    const rest = this.buf.trim();
    this.buf = "";
    return rest || null;
  }
}

/** Removes things a voice should not read: markdown, bullets, stray symbols. */
export function speakable(s: string): string {
  return s
    .replace(/[*_`#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function validMarks(input: unknown, width: number, height: number): RawMark[] {
  if (!Array.isArray(input)) return [];
  const out: RawMark[] = [];
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  for (const m of input.slice(0, 3)) {
    if (!m || typeof m !== "object") continue;
    const r = m as Record<string, unknown>;
    const x = num(r.x);
    const y = num(r.y);
    if (x === undefined || y === undefined) continue;
    const label = typeof r.label === "string" ? r.label.trim().slice(0, 40) || undefined : undefined;
    const cx = Math.min(Math.max(x, 0), width);
    const cy = Math.min(Math.max(y, 0), height);
    if (r.type === "arrow") out.push({ type: "arrow", x: cx, y: cy, label });
    else if (r.type === "circle") out.push({ type: "circle", x: cx, y: cy, radius: Math.min(Math.max(num(r.radius) ?? 36, 8), 400), label });
    else if (r.type === "box") {
      const w = num(r.width);
      const h = num(r.height);
      if (!w || !h || w <= 0 || h <= 0) continue;
      out.push({ type: "box", x: cx, y: cy, width: Math.min(w, width - cx), height: Math.min(h, height - cy), label });
    }
  }
  return out;
}

/** Checks the optional copy-box text the model sent. */
export function validCopy(raw: unknown): CopyText | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as { text?: unknown; title?: unknown; code?: unknown };
  if (typeof c.text !== "string" || !c.text.trim()) return null;
  return {
    text: c.text.replace(/^\n+|\s+$/g, "").slice(0, 20000),
    title: typeof c.title === "string" && c.title.trim() ? c.title.trim().slice(0, 48) : undefined,
    code: c.code === true,
  };
}
