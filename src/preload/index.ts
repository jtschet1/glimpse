// The small, explicit API the windows get. They never touch Node or the API key.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { AudioChunk, CopyText, MarksPayload, ProviderInfo, Rect, Settings, UiState } from "../shared/types";

function on<T>(channel: string, cb: (value: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, value: T) => cb(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

/** The palette to paint with before the first frame (asked once, synchronously). */
const themeAtStart: string = ipcRenderer.sendSync("glimpse:theme-now");

const api = {
  // Every window
  themeAtStart,
  onTheme: (cb: (id: string) => void) => on("glimpse:theme", cb),

  // Talk window
  onState: (cb: (s: UiState) => void) => on("glimpse:state", cb),
  onAudio: (cb: (a: AudioChunk) => void) => on("glimpse:audio", cb),
  onStopAudio: (cb: () => void) => on("glimpse:stop-audio", cb),
  onSettings: (cb: (s: Settings) => void) => on("glimpse:settings", cb),
  toggle: () => ipcRenderer.send("glimpse:toggle"),
  micReady: () => ipcRenderer.send("glimpse:mic-ready"),
  micFailed: (message: string) => ipcRenderer.send("glimpse:mic-failed", message),
  speechStart: () => ipcRenderer.send("glimpse:speech-start"),
  speechMisfire: () => ipcRenderer.send("glimpse:speech-misfire"),
  /** The person started talking over Claude. `heard` is what was played so far. */
  interrupt: (heard: string) => ipcRenderer.send("glimpse:interrupt", heard),
  utterance: (audio: Float32Array) => ipcRenderer.send("glimpse:utterance", audio),
  playbackDone: (turn: number) => ipcRenderer.send("glimpse:playback-done", turn),
  /** Glimpse just took a screenshot. The overlay gets the top panel's height. */
  onLooked: (cb: (top?: number) => void) => on("glimpse:looked", cb),
  setMic: (on: boolean) => ipcRenderer.send("glimpse:set-mic", on),
  setScreen: (on: boolean) => ipcRenderer.send("glimpse:set-screen", on),
  openSettings: () => ipcRenderer.send("glimpse:open-settings"),
  quit: () => ipcRenderer.send("glimpse:quit"),

  // Copy box
  onCopy: (cb: (c: CopyText & { paste: string }) => void) => on("glimpse:copy", cb),
  copyText: (text: string) => ipcRenderer.send("copy:write", text),
  closeCopy: () => ipcRenderer.send("copy:close"),
  copyHeight: (px: number) => ipcRenderer.send("copy:height", px),

  // Overlay
  onMarks: (cb: (payload: MarksPayload) => void) => on("glimpse:marks", cb),
  onObstacles: (cb: (rects: Rect[]) => void) => on("glimpse:obstacles", cb),
  onClear: (cb: () => void) => on("glimpse:clear", cb),
  onUntrack: (cb: () => void) => on("glimpse:untrack", cb),

  // Settings window
  getSettings: (): Promise<Settings> => ipcRenderer.invoke("settings:get"),
  updateSettings: (patch: Partial<Settings>): Promise<Settings> => ipcRenderer.invoke("settings:update", patch),
  setApiKey: (key: string): Promise<Settings> => ipcRenderer.invoke("settings:set-key", key),
  testConnection: (): Promise<{ ok: boolean; message: string }> => ipcRenderer.invoke("settings:test"),
  providers: (): Promise<ProviderInfo[]> => ipcRenderer.invoke("settings:providers"),
  listModels: (): Promise<{ ok: boolean; models: string[]; message?: string }> => ipcRenderer.invoke("settings:list-models"),
  sentLogCount: (): Promise<number> => ipcRenderer.invoke("sent-log:count"),
  openSentLog: (): Promise<string> => ipcRenderer.invoke("sent-log:open"),
  clearSentLog: (): Promise<number> => ipcRenderer.invoke("sent-log:clear"),
  previewVoice: (voice: string, speed: number): Promise<void> => ipcRenderer.invoke("settings:preview-voice", voice, speed),
};

export type GlimpseApi = typeof api;
contextBridge.exposeInMainWorld("glimpse", api);
