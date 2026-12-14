// One spoken conversation with Claude. Each turn sends what the person said
// plus a fresh screenshot, streams back the spoken reply sentence by sentence,
// and hands over any marks to draw.
import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageStream } from "@anthropic-ai/sdk/lib/BetaMessageStream";
import type { Screenshot } from "./capture";
import { MODEL, RESPOND_TOOL, SYSTEM_PROMPT } from "./prompt";
import { getApiKey } from "./settings";
import type { Effort } from "../shared/types";

type MessageParam = Anthropic.Beta.BetaMessageParam;
type ContentBlockParam = Anthropic.Beta.BetaContentBlockParam;
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam;

/** A mark as Claude sent it, in screenshot pixels. */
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
}

export type TurnResult =
  | { kind: "done"; spoke: boolean }
  | { kind: "aborted" }
  | { kind: "refused" }
  | { kind: "error"; reason: "setup" | "offline" | "busy" | "other"; detail: string };

// Start fresh after a long pause, or once the history (with all its
// screenshots) gets long.
const IDLE_RESET_MS = 15 * 60 * 1000;
const MAX_TURNS = 30;

/** Splits streamed text into speakable sentences. */
class SentenceSplitter {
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
function speakable(s: string): string {
  return s
    .replace(/[*_`#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function validMarks(input: unknown, width: number, height: number): RawMark[] {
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

export class Conversation {
  private client: Anthropic | null = null;
  private clientKey: string | undefined = undefined;
  private messages: MessageParam[] = [];
  /** Answers owed for the last reply's tool calls; sent with the next turn. */
  private pendingResults: ToolResult[] = [];
  private turns = 0;
  private lastActivity = 0;
  private stream: BetaMessageStream | null = null;

  reset() {
    this.abort();
    this.messages = [];
    this.pendingResults = [];
    this.turns = 0;
  }

  /** Stops the reply being generated, if any (the person interrupted). */
  abort() {
    this.stream?.abort();
    this.stream = null;
  }

  private getClient(): Anthropic {
    const key = getApiKey();
    if (!this.client || key !== this.clientKey) {
      // With no stored key the SDK finds credentials itself:
      // ANTHROPIC_API_KEY, or a profile from `ant auth login`.
      this.client = key ? new Anthropic({ apiKey: key }) : new Anthropic();
      this.clientKey = key;
    }
    return this.client;
  }

  /**
   * Runs one turn. `note` is extra context for Claude, e.g. that its last
   * reply was cut off when the person started talking.
   */
  async ask(said: string, shot: Screenshot | "off" | null, effort: Effort, handlers: TurnHandlers, note?: string): Promise<TurnResult> {
    const now = Date.now();
    if (now - this.lastActivity > IDLE_RESET_MS || this.turns >= MAX_TURNS) this.reset();
    this.lastActivity = now;
    this.turns++;

    const content: ContentBlockParam[] = [...this.pendingResults];
    this.pendingResults = [];
    const lines: string[] = [];
    if (shot === "off") {
      lines.push("(No screenshot: they have turned screen sharing off, so you can't see their screen. If you need to see it, say so in a few words: they can tap the Screen button.)");
    } else if (shot) {
      content.push({ type: "image", source: { type: "base64", media_type: shot.mediaType, data: shot.data } });
      lines.push(`Screenshot: ${shot.width} x ${shot.height} pixels.`);
    } else {
      lines.push("(No screenshot this turn: the screen could not be captured.)");
    }
    if (note) lines.push(note);
    lines.push(`They said: "${said}"`);
    content.push({ type: "text", text: lines.join("\n") });
    this.messages.push({ role: "user", content });

    const textSplitter = new SentenceSplitter();
    const saySplitter = new SentenceSplitter();
    let sayFed = ""; // how much of the streamed "say" field has gone to the splitter
    let spoke = false;
    const speak = (sentences: (string | null)[]) => {
      for (const s of sentences) {
        const clean = s ? speakable(s) : "";
        if (clean) {
          spoke = true;
          handlers.onSentence(clean);
        }
      }
    };
    const feedSay = (say: unknown) => {
      // The partial-JSON snapshot only ever grows; skip any that doesn't extend what we fed.
      if (typeof say !== "string" || !say.startsWith(sayFed) || say.length === sayFed.length) return;
      speak(saySplitter.push(say.slice(sayFed.length)));
      sayFed = say;
    };

    let stream: BetaMessageStream;
    try {
      stream = this.getClient().beta.messages.stream({
        model: MODEL,
        max_tokens: 64000,
        system: SYSTEM_PROMPT,
        tools: [RESPOND_TOOL],
        messages: this.messages,
        output_config: { effort },
        // Cache the conversation so far; each turn only pays for what's new.
        cache_control: { type: "ephemeral" },
        // If Claude declines on a safety filter, let the API retry on a fallback model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
    } catch (err) {
      return this.failure(err);
    }
    this.stream = stream;

    stream.on("streamEvent", (event) => {
      if (event.type === "content_block_start" && event.content_block.type === "tool_use") {
        sayFed = "";
      }
    });
    stream.on("inputJson", (_delta, snapshot) => feedSay((snapshot as { say?: unknown } | null)?.say));
    stream.on("text", (delta) => speak(textSplitter.push(delta)));

    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await stream.finalMessage();
    } catch (err) {
      if (this.stream === stream) this.stream = null;
      return this.failure(err);
    }
    if (this.stream === stream) this.stream = null;

    if (message.stop_reason === "refusal") {
      // Leave the refused reply out of the history; the person can try again.
      return { kind: "refused" };
    }

    this.messages.push({ role: "assistant", content: message.content });
    const truncated = message.stop_reason === "max_tokens";

    for (const block of message.content) {
      if (block.type === "text") {
        speak([textSplitter.flush()]);
      } else if (block.type === "tool_use") {
        const input = block.input as { say?: unknown; marks?: unknown } | null;
        // The tolerant streaming parser can hand back a cut-off input; check it.
        const ok = !truncated && block.name === RESPOND_TOOL.name && !!input && typeof input.say === "string";
        if (ok) {
          feedSay(input!.say);
          speak([saySplitter.flush()]);
          const marks = shot && shot !== "off" ? validMarks(input!.marks, shot.width, shot.height) : [];
          if (marks.length) handlers.onMarks(marks);
        }
        this.pendingResults.push(
          ok
            ? { type: "tool_result", tool_use_id: block.id, content: "Said and drawn." }
            : {
                type: "tool_result",
                tool_use_id: block.id,
                is_error: true,
                content: JSON.stringify({ INVALID_JSON: JSON.stringify(block.input) }),
              },
        );
      }
    }
    return { kind: "done", spoke };
  }

  private failure(err: unknown): TurnResult {
    if (err instanceof Anthropic.APIUserAbortError) return { kind: "aborted" };
    const detail = err instanceof Error ? err.message : String(err);
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      return { kind: "error", reason: "setup", detail };
    }
    if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError) {
      return { kind: "error", reason: "busy", detail };
    }
    if (err instanceof Anthropic.APIConnectionError) return { kind: "error", reason: "offline", detail };
    if (err instanceof Anthropic.APIError) return { kind: "error", reason: "other", detail };
    // Not an API response at all: most often no credentials were found.
    if (err instanceof Anthropic.AnthropicError) return { kind: "error", reason: "setup", detail };
    return { kind: "error", reason: "other", detail };
  }

  /** Cheap credentials check for the settings window: no tokens are used. */
  async testConnection(): Promise<{ ok: boolean; message: string }> {
    try {
      await this.getClient().models.retrieve(MODEL);
      return { ok: true, message: "Connected to Claude." };
    } catch (err) {
      const r = this.failure(err);
      if (r.kind !== "error") return { ok: false, message: "Unexpected result." };
      const why = {
        setup: "The API key was not accepted (or none was found).",
        offline: "Could not reach Claude. Is the internet connected?",
        busy: "Claude is busy right now; the key may still be fine.",
        other: "Something went wrong.",
      }[r.reason];
      return { ok: false, message: `${why} ${r.detail}` };
    }
  }
}
