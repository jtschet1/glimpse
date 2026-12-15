// Types shared by the main process, the preload script and the windows.

/** A mark Claude draws over the screen, in overlay (screen DIP) coordinates. */
export type Mark =
  | { type: "arrow"; x: number; y: number; label?: string }
  | { type: "box"; x: number; y: number; width: number; height: number; label?: string }
  | { type: "circle"; x: number; y: number; radius: number; label?: string };

/** A rectangle in overlay (display DIP) coordinates. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * What the overlay needs to keep marks on what they point at while the page
 * scrolls: a live view of the display (watched on this computer only, never
 * sent anywhere) and the screenshot the marks were made from.
 */
export interface TrackInfo {
  /** Part of the source that is this display, as fractions; null when the source is just this display. */
  crop: { x: number; y: number; w: number; h: number } | null;
  /** Source size in physical pixels. */
  width: number;
  height: number;
  /** The screenshot (JPEG) the AI saw. */
  ref: Uint8Array;
  /** Glimpse's own windows, which don't scroll with the page. */
  obstacles: Rect[];
}

export interface MarksPayload {
  marks: Mark[];
  track: TrackInfo | null;
}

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

/** Text Glimpse hands over for the person to copy and paste, shown in the copy box. */
export interface CopyText {
  text: string;
  /** A few words saying what it is, e.g. "Your email". */
  title?: string;
  /** Code, a formula or a command: shown in a fixed-width font, whitespace kept exactly. */
  code?: boolean;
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

/** An AI service Glimpse can use, as the settings window sees it. */
export interface ProviderInfo {
  id: string;
  label: string;
  /** Default server address (OpenAI-compatible providers). */
  baseURL?: string;
  keyUse: "none" | "optional" | "required";
  /** Runs on this computer: nothing leaves it. */
  local: boolean;
  defaultModel?: string;
  /** One or two sentences on how to set it up. */
  help: string;
}

export interface Settings {
  /** The chosen provider's id, and its model and server address. */
  provider: string;
  model: string;
  baseURL: string;
  /** Set when an API key is stored for this provider (the key itself never leaves the main process). */
  hasKey: boolean;
  voice: string;
  speed: number;
  effort: Effort;
  /** Let the person interrupt Claude by talking over it. */
  bargeIn: boolean;
  hotkey: string;
  /** Keep a local copy of everything sent to Claude (for checking privacy). */
  keepSentLog: boolean;
  /**
   * Bring marks back in the right place after the page scrolls. Needs Glimpse to
   * watch the screen (on this computer only) while marks are showing; off means
   * it never looks between questions.
   */
  followScroll: boolean;
  /** Color palette id (see themes.ts). */
  theme: string;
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
