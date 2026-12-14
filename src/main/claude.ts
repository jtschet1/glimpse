// The Claude adapter. Each turn sends what the person said plus a fresh
// screenshot, streams back the spoken reply sentence by sentence, and hands
// over any marks and copy text. Claude answers through the `respond` tool.
import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageStream } from "@anthropic-ai/sdk/lib/BetaMessageStream";
import {
  IDLE_RESET_MS,
  MAX_TURNS,
  SayStreamer,
  SentenceSplitter,
  screenshotLine,
  speakable,
  validCopy,
  validMarks,
  type Brain,
  type TurnHandlers,
  type TurnResult,
} from "./brain";
import type { Screenshot } from "./capture";
import { RESPOND_TOOL, systemPrompt } from "./prompt";
import type { Provider } from "./providers";
import type { CopyText, Effort } from "../shared/types";

type MessageParam = Anthropic.Beta.BetaMessageParam;
type ContentBlockParam = Anthropic.Beta.BetaContentBlockParam;
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam;
type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export class ClaudeBrain implements Brain {
  private readonly client: Anthropic;
  private readonly system: string;
  private messages: MessageParam[] = [];
  /** Answers owed for the last reply's tool calls; sent with the next turn. */
  private pendingResults: ToolResult[] = [];
  private turns = 0;
  private lastActivity = 0;
  private stream: BetaMessageStream | null = null;

  constructor(
    provider: Provider,
    private readonly model: string,
    apiKey: string | undefined,
    fetch: Fetch,
  ) {
    // With no stored key the SDK finds credentials itself:
    // ANTHROPIC_API_KEY, or a profile from `ant auth login`.
    this.client = apiKey ? new Anthropic({ apiKey, fetch }) : new Anthropic({ fetch });
    this.system = systemPrompt({ style: "tool", coords: provider.coords, madeBy: provider.madeBy(model) });
  }

  reset() {
    this.abort();
    this.messages = [];
    this.pendingResults = [];
    this.turns = 0;
  }

  abort() {
    this.stream?.abort();
    this.stream = null;
  }

  async ask(said: string, shot: Screenshot | "off" | null, effort: Effort, handlers: TurnHandlers, note?: string): Promise<TurnResult> {
    const now = Date.now();
    if (now - this.lastActivity > IDLE_RESET_MS || this.turns >= MAX_TURNS) this.reset();
    this.lastActivity = now;
    this.turns++;

    const content: ContentBlockParam[] = [...this.pendingResults];
    this.pendingResults = [];
    if (shot && shot !== "off") {
      content.push({ type: "image", source: { type: "base64", media_type: shot.mediaType, data: shot.data } });
    }
    const lines = [screenshotLine(shot, "pixels")];
    if (note) lines.push(note);
    lines.push(`They said: "${said}"`);
    content.push({ type: "text", text: lines.join("\n") });
    this.messages.push({ role: "user", content });

    const textSplitter = new SentenceSplitter();
    const say = new SayStreamer(handlers.onSentence);
    let textSpoke = false;
    const speakText = (sentences: (string | null)[]) => {
      for (const s of sentences) {
        const clean = s ? speakable(s) : "";
        if (clean) {
          textSpoke = true;
          handlers.onSentence(clean);
        }
      }
    };

    let stream: BetaMessageStream;
    try {
      stream = this.client.beta.messages.stream({
        model: this.model,
        max_tokens: 64000,
        system: this.system,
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
      if (event.type === "content_block_start" && event.content_block.type === "tool_use") say.restart();
    });
    stream.on("inputJson", (_delta, snapshot) => say.feed((snapshot as { say?: unknown } | null)?.say));
    stream.on("text", (delta) => speakText(textSplitter.push(delta)));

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

    let copied: CopyText | null = null;
    for (const block of message.content) {
      if (block.type === "text") {
        speakText([textSplitter.flush()]);
      } else if (block.type === "tool_use") {
        const input = block.input as { say?: unknown; marks?: unknown; copy?: unknown } | null;
        // The tolerant streaming parser can hand back a cut-off input; check it.
        const ok = !truncated && block.name === RESPOND_TOOL.name && !!input && typeof input.say === "string";
        if (ok) {
          say.finish(input!.say);
          const marks = shot && shot !== "off" ? validMarks(input!.marks, shot.width, shot.height) : [];
          if (marks.length) handlers.onMarks(marks);
          copied = validCopy(input!.copy);
          if (copied) handlers.onCopy(copied);
        }
        this.pendingResults.push(
          ok
            ? { type: "tool_result", tool_use_id: block.id, content: copied ? "Said, drawn, and the copy box is showing your text." : "Said and drawn." }
            : {
                type: "tool_result",
                tool_use_id: block.id,
                is_error: true,
                content: JSON.stringify({ INVALID_JSON: JSON.stringify(block.input) }),
              },
        );
      }
    }
    return { kind: "done", spoke: say.spoke || textSpoke };
  }

  private failure(err: unknown): TurnResult {
    if (err instanceof Anthropic.APIUserAbortError) return { kind: "aborted" };
    const detail = err instanceof Error ? err.message : String(err);
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      return { kind: "error", reason: "setup", detail };
    }
    if (err instanceof Anthropic.NotFoundError) return { kind: "error", reason: "setup", detail };
    if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError) {
      return { kind: "error", reason: "busy", detail };
    }
    if (err instanceof Anthropic.APIConnectionError) return { kind: "error", reason: "offline", detail };
    if (err instanceof Anthropic.APIError) return { kind: "error", reason: "other", detail };
    // Not an API response at all: most often no credentials were found.
    if (err instanceof Anthropic.AnthropicError) return { kind: "error", reason: "setup", detail };
    return { kind: "error", reason: "other", detail };
  }

  /** Cheap credentials check: no tokens are used. */
  async testConnection(): Promise<{ ok: boolean; message: string }> {
    try {
      await this.client.models.retrieve(this.model);
      return { ok: true, message: `Connected to Claude (${this.model}).` };
    } catch (err) {
      const r = this.failure(err);
      if (r.kind !== "error") return { ok: false, message: "Unexpected result." };
      const why = {
        setup: "The API key or model name was not accepted (or no key was found).",
        offline: "Could not reach Claude. Is the internet connected?",
        unreachable: "Could not reach Claude.",
        busy: "Claude is busy right now; the key may still be fine.",
        other: "Something went wrong.",
      }[r.reason];
      return { ok: false, message: `${why} ${r.detail}` };
    }
  }
}

/** Claude models to offer in settings. */
export async function listClaudeModels(apiKey: string | undefined, fetch: Fetch): Promise<string[]> {
  const client = apiKey ? new Anthropic({ apiKey, fetch }) : new Anthropic({ fetch });
  const ids: string[] = [];
  for await (const m of client.models.list({ limit: 100 })) ids.push(m.id);
  return ids;
}
