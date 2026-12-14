// Types shared by the main process, the preload script and the windows.

/** A mark Claude draws over the screen, in overlay (screen DIP) coordinates. */
export type Mark =
  | { type: "arrow"; x: number; y: number; label?: string }
  | { type: "box"; x: number; y: number; width: number; height: number; label?: string }
  | { type: "circle"; x: number; y: number; radius: number; label?: string };

/** What the talk window shows. The main process owns this state. */
export type Phase =
  | "off" // conversation not started
  | "loading" // models getting ready (first run downloads them)
  | "listening" // waiting for the person to talk
  | "hearing" // the person is talking right now
  | "thinking" // waiting on Claude
  | "speaking" // Claude's reply is playing
  | "needs-setup" // no Claude credentials yet
  | "error";

export interface UiState {
  phase: Phase;
  /** Large status line, e.g. "I'm listening". */
  status: string;
  /** What the person last said (as heard). */
  heard?: string;
  /** What Claude is saying right now. */
  caption?: string;
  /** 0..1 while models download on first run. */
  progress?: number;
  /** The person's mute switches: microphone, and screen sharing. */
  mic: boolean;
  screen: boolean;
}

export interface AudioChunk {
  turn: number;
  text: string;
  samples: Float32Array;
  sampleRate: number;
  /** True for the last chunk of a reply. */
  last: boolean;
}

export type Effort = "low" | "medium" | "high";

export interface Settings {
  /** Set when an API key is stored (the key itself never leaves the main process). */
  hasApiKey: boolean;
  voice: string;
  speed: number;
  effort: Effort;
  /** Let the person interrupt Claude by talking over it. */
  bargeIn: boolean;
  hotkey: string;
}

export const VOICES: { id: string; label: string }[] = [
  { id: "af_heart", label: "Heart (warm, American)" },
  { id: "af_bella", label: "Bella (bright, American)" },
  { id: "af_sarah", label: "Sarah (calm, American)" },
  { id: "am_michael", label: "Michael (American)" },
  { id: "am_fenrir", label: "Fenrir (deep, American)" },
  { id: "bf_emma", label: "Emma (British)" },
  { id: "bm_george", label: "George (British)" },
];
