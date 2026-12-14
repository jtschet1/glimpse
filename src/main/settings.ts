// Settings live in a JSON file in the app's user-data folder. The API key is
// encrypted with the OS keychain (Electron safeStorage) when one is available.
import { app, safeStorage } from "electron";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Effort, Settings } from "../shared/types";

interface Stored {
  apiKey?: { enc: boolean; data: string };
  voice: string;
  speed: number;
  effort: Effort;
  bargeIn: boolean;
  hotkey: string;
}

const DEFAULTS: Stored = {
  voice: "af_heart",
  speed: 0.95,
  effort: "low",
  bargeIn: true,
  hotkey: "CommandOrControl+Alt+G",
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
  return cache!;
}

function save(s: Stored) {
  cache = s;
  writeFileSync(file(), JSON.stringify(s, null, 2), { mode: 0o600 });
}

export function getSettings(): Settings {
  const s = load();
  return {
    hasApiKey: !!s.apiKey,
    voice: s.voice,
    speed: s.speed,
    effort: s.effort,
    bargeIn: s.bargeIn,
    hotkey: s.hotkey,
  };
}

export function updateSettings(patch: Partial<Omit<Settings, "hasApiKey">>): Settings {
  const s = { ...load() };
  if (patch.voice !== undefined) s.voice = String(patch.voice);
  if (patch.speed !== undefined) s.speed = Math.min(1.4, Math.max(0.6, Number(patch.speed) || 1));
  if (patch.effort !== undefined && ["low", "medium", "high"].includes(patch.effort)) s.effort = patch.effort;
  if (patch.bargeIn !== undefined) s.bargeIn = !!patch.bargeIn;
  if (patch.hotkey !== undefined) s.hotkey = String(patch.hotkey);
  save(s);
  return getSettings();
}

/** Stores (or with an empty string, removes) the Anthropic API key. */
export function setApiKey(key: string) {
  const s = { ...load() };
  const trimmed = key.trim();
  if (!trimmed) {
    delete s.apiKey;
  } else if (safeStorage.isEncryptionAvailable()) {
    s.apiKey = { enc: true, data: safeStorage.encryptString(trimmed).toString("base64") };
  } else {
    s.apiKey = { enc: false, data: trimmed };
  }
  save(s);
}

export function getApiKey(): string | undefined {
  const k = load().apiKey;
  if (!k) return undefined;
  try {
    return k.enc ? safeStorage.decryptString(Buffer.from(k.data, "base64")) : k.data;
  } catch {
    return undefined;
  }
}
