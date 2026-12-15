// Settings live in a JSON file in the app's user-data folder. The API key is
// encrypted with the OS keychain (Electron safeStorage) when one is available.
import { app, safeStorage } from "electron";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getProvider } from "./providers";
import { DEFAULT_THEME, getTheme } from "../shared/themes";
import type { Effort, Settings } from "../shared/types";

type StoredKey = { enc: boolean; data: string };

interface Stored {
  provider?: string;
  /** Per provider id. */
  models: Record<string, string>;
  baseURLs: Record<string, string>;
  keys: Record<string, StoredKey>;
  /** Before providers: the Anthropic key. Moved into `keys` on load. */
  apiKey?: StoredKey;
  voice: string;
  speed: number;
  effort: Effort;
  bargeIn: boolean;
  hotkey: string;
  keepSentLog: boolean;
  followScroll: boolean;
  theme: string;
}

const DEFAULTS: Stored = {
  models: {},
  baseURLs: {},
  keys: {},
  voice: "af_heart",
  speed: 0.95,
  effort: "low",
  bargeIn: true,
  hotkey: "CommandOrControl+Alt+G",
  keepSentLog: false,
  followScroll: true,
  theme: DEFAULT_THEME,
};

let cache: Stored | null = null;
const file = () => join(app.getPath("userData"), "settings.json");

function load(): Stored {
  if (cache) return cache;
  try {
    cache = existsSync(file()) ? { ...DEFAULTS, ...JSON.parse(readFileSync(file(), "utf8")) } : { ...DEFAULTS };
  } catch {
    cache = { ...DEFAULTS };
  }
  const s = cache!;
  if (s.apiKey) {
    // Settings from before providers: that key was for Claude.
    s.keys = { ...s.keys, anthropic: s.apiKey };
    delete s.apiKey;
    s.provider ??= "anthropic";
  }
  // A new install starts with a model on this computer; whoever sets it up can change that.
  s.provider ??= "ollama";
  return s;
}

function save(s: Stored) {
  cache = s;
  writeFileSync(file(), JSON.stringify(s, null, 2), { mode: 0o600 });
}

export function getSettings(): Settings {
  const s = load();
  const p = getProvider(s.provider!);
  return {
    provider: p.id,
    model: s.models[p.id] ?? p.defaultModel ?? "",
    baseURL: s.baseURLs[p.id] ?? p.baseURL ?? "",
    hasKey: !!s.keys[p.id],
    voice: s.voice,
    speed: s.speed,
    effort: s.effort,
    bargeIn: s.bargeIn,
    hotkey: s.hotkey,
    keepSentLog: s.keepSentLog,
    followScroll: s.followScroll,
    theme: getTheme(s.theme).id,
  };
}

export function updateSettings(patch: Partial<Omit<Settings, "hasKey">>): Settings {
  const s = { ...load() };
  if (patch.provider !== undefined) s.provider = getProvider(String(patch.provider)).id;
  const id = s.provider!;
  if (patch.model !== undefined) s.models = { ...s.models, [id]: String(patch.model).trim() };
  if (patch.baseURL !== undefined) {
    const url = String(patch.baseURL).trim();
    if (!url || /^https?:\/\/\S+$/i.test(url)) s.baseURLs = { ...s.baseURLs, [id]: url || (getProvider(id).baseURL ?? "") };
  }
  if (patch.voice !== undefined) s.voice = String(patch.voice);
  if (patch.speed !== undefined) s.speed = Math.min(1.4, Math.max(0.6, Number(patch.speed) || 1));
  if (patch.effort !== undefined && ["low", "medium", "high"].includes(patch.effort)) s.effort = patch.effort;
  if (patch.bargeIn !== undefined) s.bargeIn = !!patch.bargeIn;
  if (patch.hotkey !== undefined) s.hotkey = String(patch.hotkey);
  if (patch.keepSentLog !== undefined) s.keepSentLog = !!patch.keepSentLog;
  if (patch.followScroll !== undefined) s.followScroll = !!patch.followScroll;
  if (patch.theme !== undefined) s.theme = getTheme(String(patch.theme)).id;
  save(s);
  return getSettings();
}

/** Stores (or with an empty string, removes) the current provider's API key. */
export function setApiKey(key: string) {
  const s = { ...load() };
  const id = s.provider!;
  const keys = { ...s.keys };
  const trimmed = key.trim();
  if (!trimmed) {
    delete keys[id];
  } else if (safeStorage.isEncryptionAvailable()) {
    keys[id] = { enc: true, data: safeStorage.encryptString(trimmed).toString("base64") };
  } else {
    keys[id] = { enc: false, data: trimmed };
  }
  s.keys = keys;
  save(s);
}

/** The API key stored for a provider (the current one by default). */
export function getApiKey(providerId = load().provider!): string | undefined {
  const k = load().keys[providerId];
  if (!k) return undefined;
  try {
    return k.enc ? safeStorage.decryptString(Buffer.from(k.data, "base64")) : k.data;
  } catch {
    return undefined;
  }
}
