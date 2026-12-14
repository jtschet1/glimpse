// The adapter for every OpenAI-compatible service: OpenAI, Gemini, OpenRouter,
// and models running on this computer through Ollama, LM Studio, llama.cpp and
// the like. The model answers with one JSON object, {say, marks, copy}; "say"
// is read out of the stream as it is written so the voice can start early.
//
// Unlike Claude, these conversations keep only the latest screenshot: earlier
// turns are sent as text. Local models have small context windows, and many
// services charge for every resent image.
import OpenAI from "openai";
import type { ChatCompletionContentPart, ChatCompletionMessageParam } from "openai/resources/chat/completions";
import {
  IDLE_RESET_MS,
  MAX_TURNS,
  SayStreamer,
  fromNormalized,
  partialSay,
  screenshotLine,
  validCopy,
  validMarks,
  type Brain,
  type TurnHandlers,
  type TurnResult,
} from "./brain";
import type { Screenshot } from "./capture";
import { RESPOND_TOOL, systemPrompt } from "./prompt";
import type { Provider } from "./providers";
import type { Effort } from "../shared/types";

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** Earlier turns kept, as text (a turn is their words plus the reply). */
const HISTORY_TURNS = 8;

export class OpenAICompatBrain implements Brain {
  private readonly client: OpenAI;
  private readonly system: string;
  /** Earlier turns, text only. */
  private history: ChatCompletionMessageParam[] = [];
  private turns = 0;
  private lastActivity = 0;
  private abortController: AbortController | null = null;
  /** Whether the server accepts a JSON schema for the reply; learned on first use. */
  private structured = true;

  constructor(
    private readonly provider: Provider,
    private readonly model: string,
    private readonly baseURL: string,
    apiKey: string | undefined,
    fetch: Fetch,
  ) {
    // Local servers ignore the key, but the SDK needs a value to send.
    this.client = new OpenAI({ apiKey: apiKey || "not-needed", baseURL, fetch, maxRetries: provider.local ? 0 : 2 });
    this.system = systemPrompt({ style: "json", coords: provider.coords, madeBy: provider.madeBy(model) });
  }

  reset() {
    this.abort();
    this.history = [];
    this.turns = 0;
  }

  abort() {
    this.abortController?.abort();
    this.abortController = null;
  }

  async ask(said: string, shot: Screenshot | "off" | null, _effort: Effort, handlers: TurnHandlers, note?: string): Promise<TurnResult> {
    if (!this.model) return { kind: "error", reason: "setup", detail: "No model is chosen in settings." };
    const now = Date.now();
    if (now - this.lastActivity > IDLE_RESET_MS || this.turns >= MAX_TURNS) this.reset();
    this.lastActivity = now;
    this.turns++;

    const lines = [screenshotLine(shot, this.provider.coords)];
    if (note) lines.push(note);
    lines.push(`They said: "${said}"`);
    const text = lines.join("\n");
    const content: ChatCompletionContentPart[] = [{ type: "text", text }];
    if (shot && shot !== "off") {
      content.unshift({ type: "image_url", image_url: { url: `data:${shot.mediaType};base64,${shot.data}` } });
    }
    const messages: ChatCompletionMessageParam[] = [
      { role: "system", content: this.system },
      ...this.history,
      { role: "user", content },
    ];

    const controller = new AbortController();
    this.abortController = controller;
    const say = new SayStreamer(handlers.onSentence);
    let raw = "";
    try {
      raw = await this.stream(messages, controller.signal, (soFar) => {
        const s = partialSay(visibleText(soFar));
        if (s !== undefined) say.feed(s);
      });
    } catch (err) {
      return this.failure(err);
    } finally {
      if (this.abortController === controller) this.abortController = null;
    }

    const visible = visibleText(raw);
    const reply = parseReply(visible);
    if (reply) {
      say.finish(typeof reply.say === "string" ? reply.say : "");
      if (shot && shot !== "off") {
        const rawMarks = this.provider.coords === "normalized" ? fromNormalized(reply.marks, shot.width, shot.height) : reply.marks;
        const marks = validMarks(rawMarks, shot.width, shot.height);
        if (marks.length) handlers.onMarks(marks);
      }
      const copy = validCopy(reply.copy);
      if (copy) handlers.onCopy(copy);
    } else if (!say.spoke && visible && !visible.includes("{")) {
      // The model ignored the format and just talked: say that.
      say.finish(visible);
    }

    // Remember this turn as text only.
    const earlier = shot && shot !== "off" ? text.replace(/^Screenshot[^\n]*/, "(A screenshot was shown at the time.)") : text;
    this.history.push({ role: "user", content: earlier }, { role: "assistant", content: visible || "{}" });
    this.history = this.history.slice(-HISTORY_TURNS * 2);
    return { kind: "done", spoke: say.spoke };
  }

  /** Streams one reply, returning the full text; retries once without a JSON schema if the server rejects it. */
  private async stream(messages: ChatCompletionMessageParam[], signal: AbortSignal, onText: (soFar: string) => void): Promise<string> {
    for (;;) {
      try {
        const stream = await this.client.chat.completions.create(
          {
            model: this.model,
            messages,
            stream: true,
            ...(this.structured
              ? {
                  response_format: {
                    type: "json_schema" as const,
                    json_schema: { name: "respond", schema: RESPOND_TOOL.input_schema as Record<string, unknown>, strict: false },
                  },
                }
              : {}),
          },
          { signal },
        );
        let text = "";
        for await (const chunk of stream) {
          const delta = chunk.choices[0]?.delta?.content;
          if (delta) {
            text += delta;
            onText(text);
          }
        }
        return text;
      } catch (err) {
        if (this.structured && err instanceof OpenAI.BadRequestError && /response_format|json_schema|schema/i.test(err.message)) {
          this.structured = false; // fall back to asking for JSON in the prompt alone
          continue;
        }
        throw err;
      }
    }
  }

  private failure(err: unknown): TurnResult {
    if (err instanceof OpenAI.APIUserAbortError) return { kind: "aborted" };
    const detail = err instanceof Error ? err.message : String(err);
    if (err instanceof OpenAI.APIConnectionError) return { kind: "error", reason: this.provider.local ? "unreachable" : "offline", detail };
    if (err instanceof OpenAI.AuthenticationError || err instanceof OpenAI.PermissionDeniedError || err instanceof OpenAI.NotFoundError) {
      return { kind: "error", reason: "setup", detail };
    }
    if (err instanceof OpenAI.RateLimitError || err instanceof OpenAI.InternalServerError) return { kind: "error", reason: "busy", detail };
    return { kind: "error", reason: "other", detail };
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    const where = `${this.provider.label} at ${this.baseURL}`;
    let ids: string[];
    try {
      ids = await listModelIds(this.client);
    } catch (err) {
      if (err instanceof OpenAI.APIConnectionError) {
        return { ok: false, message: this.provider.local ? `Couldn't reach ${where}. Is it running?` : `Couldn't reach ${where}. Is the internet connected?` };
      }
      if (err instanceof OpenAI.AuthenticationError || err instanceof OpenAI.PermissionDeniedError) {
        return { ok: false, message: "The API key was not accepted." };
      }
      return { ok: false, message: `Something went wrong: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (!this.model) return { ok: false, message: "Connected, but no model is chosen yet. Load the list and pick one." };
    if (ids.length && !ids.includes(this.model)) {
      return { ok: false, message: `Connected, but "${this.model}" isn't one of the ${ids.length} models offered there.` };
    }
    return { ok: true, message: `Connected to ${this.provider.label} (${this.model}). Make sure this model can see images.` };
  }
}

/** Models offered by an OpenAI-compatible server. */
export async function listOpenAIModels(baseURL: string, apiKey: string | undefined, fetch: Fetch): Promise<string[]> {
  return listModelIds(new OpenAI({ apiKey: apiKey || "not-needed", baseURL, fetch, maxRetries: 0 }));
}

async function listModelIds(client: OpenAI): Promise<string[]> {
  const ids: string[] = [];
  for await (const m of client.models.list()) ids.push(m.id.replace(/^models\//, ""));
  return ids.sort();
}

/** The reply without any thinking the model wrote out (<think>…</think>). */
function visibleText(raw: string): string {
  let t = raw.replace(/<think>[\s\S]*?<\/think>/g, "");
  const open = t.indexOf("<think>");
  if (open >= 0) t = t.slice(0, open); // still thinking
  return t.trim();
}

/** Finds the JSON object in a reply, tolerating code fences or stray words around it. */
function parseReply(text: string): { say?: unknown; marks?: unknown; copy?: unknown } | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const v = JSON.parse(text.slice(start, end + 1));
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}
