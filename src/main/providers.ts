// The AI services Glimpse can use. Claude uses Anthropic's own API; everything
// else speaks the OpenAI-compatible chat format, which most services and local
// model apps (Ollama, LM Studio, llama.cpp, vLLM) accept.
import type { ProviderInfo } from "../shared/types";

export interface Provider extends ProviderInfo {
  kind: "anthropic" | "openai";
  /** How the model should give coordinates (see prompt.ts). */
  coords: "pixels" | "normalized";
  /** Largest screenshot edge to send, and optionally the largest short side. */
  maxEdge: number;
  maxShortEdge?: number;
  /** Who to credit if the person asks what Glimpse runs on. */
  madeBy: (model: string) => string;
}

const local = (model: string) => `${model ? `an AI model called ${model}` : "an AI model"}, running right here on this computer`;

export const PROVIDERS: Provider[] = [
  {
    id: "ollama",
    label: "Ollama (on this computer)",
    kind: "openai",
    baseURL: "http://localhost:11434/v1",
    keyUse: "none",
    local: true,
    coords: "pixels",
    maxEdge: 1280,
    help: "Everything stays on this computer. Install Ollama from ollama.com, then download a model that can see images, for example: ollama pull qwen2.5vl:7b",
    madeBy: local,
  },
  {
    id: "lmstudio",
    label: "LM Studio (on this computer)",
    kind: "openai",
    baseURL: "http://localhost:1234/v1",
    keyUse: "none",
    local: true,
    coords: "pixels",
    maxEdge: 1280,
    help: "Everything stays on this computer. In LM Studio, load a vision model and start the local server (Developer tab).",
    madeBy: local,
  },
  {
    id: "anthropic",
    label: "Claude (Anthropic)",
    kind: "anthropic",
    keyUse: "optional",
    local: false,
    defaultModel: "claude-opus-5-5",
    coords: "pixels",
    maxEdge: 2576,
    help: "Create an API key at console.anthropic.com. Or leave the key empty if this computer is signed in with `ant auth login` or has ANTHROPIC_API_KEY set.",
    madeBy: () => "Claude, an AI made by a company called Anthropic",
  },
  {
    id: "openai",
    label: "OpenAI",
    kind: "openai",
    baseURL: "https://api.openai.com/v1",
    keyUse: "required",
    local: false,
    coords: "pixels",
    // OpenAI scales images so the short side is at most 768 pixels; send that size.
    maxEdge: 2048,
    maxShortEdge: 768,
    help: "Create an API key at platform.openai.com, then pick a model that can see images.",
    madeBy: (model) => `${model || "an AI model"}, an AI made by a company called OpenAI`,
  },
  {
    id: "gemini",
    label: "Google Gemini",
    kind: "openai",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    keyUse: "required",
    local: false,
    // Gemini is trained to give positions on a 0 to 1000 scale.
    coords: "normalized",
    maxEdge: 1536,
    help: "Create an API key in Google AI Studio (aistudio.google.com), then pick a Gemini model.",
    madeBy: () => "Gemini, an AI made by Google",
  },
  {
    id: "openrouter",
    label: "OpenRouter (many models)",
    kind: "openai",
    baseURL: "https://openrouter.ai/api/v1",
    keyUse: "required",
    local: false,
    coords: "pixels",
    maxEdge: 1568,
    help: "One key for models from many companies. Create it at openrouter.ai, then pick a model that accepts images.",
    madeBy: (model) => `an AI model called ${model || "unknown"}`,
  },
  {
    id: "custom",
    label: "Other (OpenAI-compatible server)",
    kind: "openai",
    baseURL: "http://localhost:8080/v1",
    keyUse: "optional",
    local: false,
    coords: "pixels",
    maxEdge: 1568,
    help: "Any server with an OpenAI-style /v1/chat/completions endpoint, such as llama.cpp, vLLM or a company gateway.",
    madeBy: (model) => `an AI model called ${model || "unknown"}`,
  },
];

export function getProvider(id: string): Provider {
  return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS.find((p) => p.id === "anthropic")!;
}

/** Info the settings window needs (no functions). */
export const PROVIDER_INFO: ProviderInfo[] = PROVIDERS.map(({ id, label, baseURL, keyUse, local, defaultModel, help }) => ({
  id,
  label,
  baseURL,
  keyUse,
  local,
  defaultModel,
  help,
}));

/** Screenshot size to send: fit within the provider's limits, keeping the shape. */
export function fitFor(p: Provider, width: number, height: number): { width: number; height: number } {
  let k = Math.min(1, p.maxEdge / Math.max(width, height));
  if (p.maxShortEdge) k = Math.min(k, p.maxShortEdge / Math.min(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}
