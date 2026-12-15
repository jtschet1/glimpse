// Glimpse main process: owns the windows, the conversation state, the local
// speech models and the screen overlay.
import { app, BrowserWindow, clipboard, desktopCapturer, globalShortcut, webContents, ipcMain, net, protocol, screen, session, shell, systemPreferences, type Display } from "electron";
import { join, normalize, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { activeDisplay, captureDisplay, liveSourceFor, type Screenshot } from "./capture";
import { getTheme } from "../shared/themes";
import type { Brain, RawMark, TurnResult } from "./brain";
import { ClaudeBrain, listClaudeModels } from "./claude";
import { listOpenAIModels, OpenAICompatBrain } from "./openai-compat";
import { fitFor, getProvider, PROVIDER_INFO } from "./providers";
import { clearSentLog, recordingFetch, sentLogCount, sentLogFolder } from "./sent-log";
import { getApiKey, getSettings, setApiKey, updateSettings } from "./settings";
import { Speech } from "./speech";
import type { AudioChunk, CopyText, Mark, MarksPayload, Phase, Rect, Settings, TrackInfo, UiState } from "../shared/types";

const log = (...a: unknown[]) => console.log("[glimpse]", ...a);

// ---- startup flags (for development) ---------------------------------------
const argv = process.argv;
const DEMO = argv.includes("--demo"); // draw sample marks and speak, no Claude needed
// --ask "text" (repeatable): run turns with this text instead of the microphone
const DEBUG_ASKS = argv.flatMap((a, i) => (a === "--ask" && argv[i + 1] ? [argv[i + 1]] : []));

if (process.platform === "linux") app.commandLine.appendSwitch("enable-transparent-visuals");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

// Packaged builds serve the windows from glimpse://app/ so fetch() and audio
// worklets work the same as in development.
protocol.registerSchemesAsPrivileged([
  { scheme: "glimpse", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);

const RENDERER_DIR = join(import.meta.dirname, "../renderer");
const PRELOAD = join(import.meta.dirname, "../preload/index.cjs");
const ICON = join(RENDERER_DIR, "icon.png");

function pageUrl(name: "pill" | "overlay" | "settings" | "copy"): string {
  const dev = process.env.ELECTRON_RENDERER_URL;
  return dev ? `${dev}/${name}/index.html` : `glimpse://app/${name}/index.html`;
}

// ---- state -----------------------------------------------------------------
const STATUS: Record<Phase, string> = {
  off: "Tap the button to talk with Glimpse",
  loading: "Getting ready…",
  listening: "I'm listening. Ask me anything about your screen.",
  hearing: "Listening…",
  thinking: "Thinking…",
  speaking: "",
  "needs-setup": "Glimpse isn't set up yet. Please ask the person who set it up for you.",
  error: "Something went wrong.",
};

let pill: BrowserWindow | null = null;
let overlay: BrowserWindow | null = null;
let settingsWin: BrowserWindow | null = null;
let copyWin: BrowserWindow | null = null;
let overlayLoaded: Promise<void> = Promise.resolve();

// Privacy first: the microphone and screen sharing start off every time, and only
// the person turns them on.
let state: UiState = { phase: "off", status: STATUS.off, mic: false, screen: false };
let active = false; // conversation switched on
let micReady = false;
let turn = 0; // bumps on every new utterance/interrupt; stale work checks it
let interruptNote: string | undefined;
let afterSpeech: Phase = "listening"; // where to go when the current reply finishes playing

// ---- the AI behind Glimpse ---------------------------------------------------
// Rebuilt whenever the provider, model, address or key changes.
let current: { sig: string; brain: Brain } | null = null;
// Every request goes through recordingFetch, which keeps a local copy when that setting is on.
const sendFetch = recordingFetch(() => getSettings().keepSentLog);

function brain(): Brain {
  const s = getSettings();
  const key = getApiKey();
  const sig = JSON.stringify([s.provider, s.model, s.baseURL, key]);
  if (current?.sig !== sig) {
    current?.brain.reset();
    const p = getProvider(s.provider);
    const b = p.kind === "anthropic" ? new ClaudeBrain(p, s.model, key, sendFetch) : new OpenAICompatBrain(p, s.model, s.baseURL, key, sendFetch);
    current = { sig, brain: b };
    log(`using ${p.label}${s.model ? `, model ${s.model}` : ""}`);
  }
  return current.brain;
}

const abortReply = () => current?.brain.abort();
const speech = new Speech((progress) => {
  if (state.phase === "loading") {
    setState({ ...state, progress, status: progress < 1 ? "Getting ready… the first time takes a minute or two." : STATUS.loading });
  }
});

function setState(next: UiState) {
  state = next;
  pill?.webContents.send("glimpse:state", state);
}

function setPhase(phase: Phase, extra: Partial<UiState> = {}) {
  let status = STATUS[phase];
  if (phase === "listening" && !state.mic) status = "Your microphone is off. Tap Mic to talk.";
  if (phase === "thinking" && state.screen) status = "Looking at your screen…";
  setState({ phase, status, heard: state.heard, mic: state.mic, screen: state.screen, ...extra });
}

/** The mute switches, like a video call's "Mute" and "Stop sharing". */
function setMic(on: boolean) {
  if (on === state.mic) return;
  state = { ...state, mic: on };
  log(`microphone ${on ? "on" : "off"}`);
  if (on) void askMacForMicrophone();
  if (!on && state.phase === "hearing") turn++; // drop whatever was being said
  if (active && (state.phase === "listening" || state.phase === "hearing")) setPhase("listening");
  else setState(state);
}

/**
 * Set when screen sharing is turned off. The AI is sent the conversation so far
 * with every question, so the next question starts a fresh conversation:
 * screenshots shared earlier, and replies that described them, are never sent again.
 */
let forgetEarlier = false;

function setScreen(on: boolean) {
  if (on === state.screen) return;
  log(`screen sharing ${on ? "on" : "off"}`);
  if (!on) {
    clearMarks();
    forgetEarlier = true;
  }
  if (on && !macAllowsScreen()) void showMacScreenPermission();
  setState({ ...state, screen: on });
}

// ---- speaking --------------------------------------------------------------
let ttsChain: Promise<void> = Promise.resolve();

/** Queues text to be spoken for turn `t`. An empty text marks the end of the reply. */
function say(t: number, text: string, last = false) {
  ttsChain = ttsChain
    .then(async () => {
      if (t !== turn || !active) return;
      let chunk: AudioChunk = { turn: t, text, samples: new Float32Array(0), sampleRate: 24000, last };
      if (text) {
        const started = Date.now();
        const audio = await speech.synthesize(text, getSettings().voice, getSettings().speed);
        if (t !== turn || !active) return; // interrupted while synthesizing
        log(`voice ${Date.now() - started}ms for ${(audio.samples.length / audio.sampleRate).toFixed(1)}s: ${text}`);
        chunk = { ...chunk, ...audio };
        if (state.phase === "thinking" || state.phase === "listening") setPhase("speaking");
      }
      pill?.webContents.send("glimpse:audio", chunk);
    })
    .catch((err) => log("voice failed:", err));
}

function stopSpeaking() {
  pill?.webContents.send("glimpse:stop-audio");
}

// ---- the conversation loop -------------------------------------------------
async function startConversation() {
  if (active) return;
  active = true;
  afterSpeech = "listening";
  setPhase("loading", { heard: undefined, progress: undefined });
  try {
    await speech.ready();
  } catch (err) {
    log("models failed to load:", err);
    active = false;
    setPhase("error", { status: "Glimpse couldn't get its voice ready. Check the internet connection and try again." });
    return;
  }
  await waitFor(() => micReady || !active || !state.mic);
  if (!active) return;
  setPhase("listening");
  const t = ++turn;
  say(t, greeting());
  say(t, "", true);
}

function stopConversation() {
  active = false;
  turn++;
  abortReply();
  stopSpeaking();
  clearMarks();
  closeCopy();
  setPhase("off", { heard: undefined });
}

/** Whisper writes things like "[BLANK_AUDIO]" or "(music)" for non-speech. */
function cleanTranscript(text: string): string {
  const t = text.replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, " ").replace(/\s+/g, " ").trim();
  return /[a-z0-9]/i.test(t) ? t : "";
}

async function onUtterance(audio: Float32Array) {
  if (!active) return;
  const t = ++turn;
  abortReply();
  const note = interruptNote;
  interruptNote = undefined;
  setPhase("thinking");
  const started = Date.now();
  let text = "";
  try {
    text = cleanTranscript(await speech.transcribe(audio));
  } catch (err) {
    log("transcription failed:", err);
  }
  log(`heard in ${Date.now() - started}ms (${(audio.length / 16000).toFixed(1)}s of audio): ${JSON.stringify(text)}`);
  if (t !== turn) return;
  if (!text) {
    setPhase("listening");
    return;
  }
  await runTurn(t, text, note);
}

async function runTurn(t: number, text: string, note?: string) {
  const started = Date.now();
  setPhase("thinking", { heard: text });

  // Hide the last turn's marks so Claude sees the screen as it really is.
  clearMarks();
  let shot: Screenshot | "off" | null = "off";
  if (state.screen && !macAllowsScreen()) {
    shot = null; // without permission macOS returns only the wallpaper
    note = [note, "(Their Mac hasn't given Glimpse permission to see the screen. If they need you to see it, tell them to allow Glimpse under Screen Recording in System Settings, then restart Glimpse.)"]
      .filter(Boolean)
      .join("\n");
  } else if (state.screen) {
    await sleep(60);
    shot = null;
    try {
      const p = getProvider(getSettings().provider);
      shot = await captureDisplay(activeDisplay(), p.kind === "anthropic" ? undefined : (w, h) => fitFor(p, w, h));
    } catch (err) {
      log("screen capture failed:", err);
    }
    log(`captured ${shot ? `${shot.width}x${shot.height}` : "nothing"} in ${Date.now() - started}ms`);
    if (shot) showLooked(shot.display);
  }
  if (t !== turn) return;
  const screenshot = shot === "off" ? null : shot;
  if (forgetEarlier) {
    forgetEarlier = false;
    brain().reset();
    log("screen sharing was turned off: starting a fresh conversation, so nothing shared earlier is sent again");
    note = [note, "(This is a fresh conversation: they turned screen sharing off, so everything before was cleared for their privacy.)"]
      .filter(Boolean)
      .join("\n");
  }

  let firstSentence = 0;
  const result: TurnResult = await brain().ask(
    text,
    shot,
    getSettings().effort,
    {
      onSentence: (s) => {
        if (t !== turn) return;
        if (!firstSentence) {
          firstSentence = Date.now();
          log(`first sentence after ${firstSentence - started}ms`);
        }
        say(t, s);
      },
      onMarks: (marks) => {
        if (t !== turn || !screenshot || !state.screen) return;
        showMarks(marks, screenshot);
      },
      onCopy: (copy) => {
        if (t !== turn) return;
        showCopy(copy);
      },
    },
    note,
  );
  log(`turn ${t} ${result.kind}${result.kind === "error" ? ` (${result.reason}: ${result.detail})` : ""} after ${Date.now() - started}ms`);
  if (t !== turn) return;

  afterSpeech = "listening";
  if (result.kind === "aborted") return;
  if (result.kind === "refused") {
    say(t, "I can't help with that one.");
  } else if (result.kind === "error") {
    const spoken = {
      setup: "I'm not set up yet. Please ask whoever set me up to check.",
      offline: "I can't reach the internet. Check the connection, then try again.",
      unreachable: "I can't reach the AI program on this computer. Please check that it's running.",
      busy: "I'm busy right now. Try again in a moment.",
      other: "Something went wrong on my end. Please ask again.",
    }[result.reason];
    if (result.reason === "setup") afterSpeech = "needs-setup";
    say(t, spoken);
  }
  // (An empty reply means Claude judged the speech wasn't meant for it: stay quiet.)
  say(t, "", true);
}

/** The first thing Glimpse says, which also tells them what's switched off. */
function greeting(): string {
  const parts = ["Hi, it's Glimpse."];
  if (!state.mic) parts.push("Your microphone is off. Tap Mic when you want me to listen.");
  if (!state.screen) parts.push("I can't see your screen until you tap Screen.");
  else if (!macAllowsScreen())
    parts.push("Your Mac hasn't let me see the screen yet. Allow Glimpse under Screen Recording in System Settings, then restart me.");
  if (state.mic) parts.push("What can I help with?");
  return parts.join(" ");
}

// ---- macOS permissions -------------------------------------------------------
// macOS asks once for the microphone; screen recording has to be switched on by
// the person in System Settings, and only takes effect after a restart.
async function askMacForMicrophone() {
  if (process.platform !== "darwin") return;
  if (systemPreferences.getMediaAccessStatus("microphone") !== "granted") {
    const ok = await systemPreferences.askForMediaAccess("microphone");
    log(`microphone permission ${ok ? "granted" : "denied"}`);
  }
}

function macAllowsScreen(): boolean {
  return process.platform !== "darwin" || systemPreferences.getMediaAccessStatus("screen") === "granted";
}

async function showMacScreenPermission() {
  log("screen recording permission missing; opening System Settings");
  try {
    // Asking for a capture adds Glimpse to the Screen Recording list (and shows macOS's own prompt).
    await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } });
  } catch {
    /* expected without permission */
  }
  await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
}

// ---- overlay marks ---------------------------------------------------------
function showMarks(raw: RawMark[], shot: Screenshot) {
  const d = shot.display;
  const kx = d.bounds.width / shot.width;
  const ky = d.bounds.height / shot.height;
  const marks: Mark[] = raw.map((m) => {
    if (m.type === "box") return { type: "box", x: m.x * kx, y: m.y * ky, width: m.width! * kx, height: m.height! * ky, label: m.label };
    if (m.type === "circle") return { type: "circle", x: m.x * kx, y: m.y * ky, radius: m.radius! * kx, label: m.label };
    return { type: "arrow", x: m.x * kx, y: m.y * ky, label: m.label };
  });
  marksShown = true;
  const token = ++marksToken;
  void (async () => {
    // A live view so the marks can come back in the right place after the page
    // scrolls: only if the person allows it in Settings, on this computer only,
    // while marks are showing and Screen is on. Never sent anywhere.
    let track: TrackInfo | null = null;
    if (getSettings().followScroll && state.screen) {
      try {
        const src = await liveSourceFor(d);
        liveSource = src.source;
        track = { crop: src.crop, width: src.width, height: src.height, ref: Buffer.from(shot.data, "base64"), obstacles: obstacles(d) };
      } catch (err) {
        log("marks won't come back after scrolling:", err);
      }
    }
    if (token !== marksToken || !marksShown) return;
    const payload: MarksPayload = { marks, track };
    showOverlay(d, "glimpse:marks", payload);
  })();
}

let marksToken = 0;
/** The screen the overlay may watch while marks are showing (see the display-media handler). */
let liveSource: Electron.DesktopCapturerSource | null = null;

/** Glimpse's own windows on display `d`, in the overlay's coordinates. */
function obstacles(d: Display): Rect[] {
  const out: Rect[] = [];
  for (const w of [pill, copyWin]) {
    if (!w || w.isDestroyed()) continue; // (a hidden copy box is masked too: it can appear any moment)
    const b = w.getBounds();
    out.push({ x: b.x - d.bounds.x, y: b.y - d.bounds.y, width: b.width, height: b.height });
  }
  return out;
}

let marksShown = false;
let lookTimer: NodeJS.Timeout | undefined;

/** Briefly outlines the screen so the person sees that Glimpse just looked at it. */
function showLooked(d: Display) {
  pill?.webContents.send("glimpse:looked");
  showOverlay(d, "glimpse:looked", d.workArea.y - d.bounds.y); // keep the tag below any top panel
  clearTimeout(lookTimer);
  lookTimer = setTimeout(() => {
    lookTimer = undefined;
    if (!marksShown) overlay?.hide();
  }, 2000);
}

function showOverlay(d: Display, channel: string, payload?: unknown) {
  const win = ensureOverlay(d);
  void overlayLoaded.then(() => {
    if (win.isDestroyed()) return;
    win.webContents.send(channel, payload);
    win.showInactive();
    win.setAlwaysOnTop(true, "screen-saver");
  });
}

function clearMarks() {
  marksShown = false;
  marksToken++;
  liveSource = null;
  clearTimeout(lookTimer);
  lookTimer = undefined;
  if (!overlay) return;
  overlay.webContents.send("glimpse:clear");
  overlay.hide(); // hidden when empty: never risk covering the screen (or a screenshot)
}

function ensureOverlay(d: Display): BrowserWindow {
  if (!overlay || overlay.isDestroyed()) {
    overlay = new BrowserWindow({
      ...d.bounds,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      enableLargerThanScreen: true,
      webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true },
    });
    overlay.setIgnoreMouseEvents(true);
    overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    overlayLoaded = overlay.loadURL(pageUrl("overlay")).catch((err) => log("overlay failed to load:", err));
  } else {
    overlay.setBounds(d.bounds);
  }
  return overlay;
}

// ---- the copy box ------------------------------------------------------------
// Text to paste (an email, a search, some code) in a small window above the
// talk window. It never takes focus by itself, so the person's cursor stays put.
const COPY_W = 460;
let copyHeight = 220;
let copyLoaded: Promise<void> = Promise.resolve();

function placeCopy() {
  if (!copyWin || copyWin.isDestroyed() || !pill) return;
  const p = pill.getBounds();
  const area = screen.getDisplayMatching(p).workArea;
  const height = Math.min(copyHeight, p.y - area.y - 8);
  copyWin.setBounds({ x: p.x + p.width - COPY_W, y: p.y - height + 4, width: COPY_W, height });
  if (marksShown && overlay && !overlay.isDestroyed()) {
    overlay.webContents.send("glimpse:obstacles", obstacles(screen.getDisplayMatching(overlay.getBounds())));
  }
}

function showCopy(copy: CopyText) {
  log(`copy box: ${copy.title ?? "(untitled)"}, ${copy.text.length} chars`);
  if (!copyWin || copyWin.isDestroyed()) {
    copyWin = new BrowserWindow({
      width: COPY_W,
      height: copyHeight,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: "Glimpse: text to copy",
      icon: ICON,
      webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true },
    });
    copyWin.setAlwaysOnTop(true, "floating");
    copyWin.on("closed", () => (copyWin = null));
    copyLoaded = copyWin.loadURL(pageUrl("copy")).catch((err) => log("copy box failed to load:", err));
  }
  const win = copyWin;
  void copyLoaded.then(() => {
    if (win.isDestroyed()) return;
    win.webContents.send("glimpse:copy", { ...copy, paste: process.platform === "darwin" ? "⌘+V" : "Ctrl+V" });
    placeCopy();
    win.showInactive();
  });
}

function closeCopy() {
  copyWin?.hide();
}

// ---- windows ---------------------------------------------------------------
function createPill() {
  const W = 460;
  const H = 222;
  const area = screen.getPrimaryDisplay().workArea;
  pill = new BrowserWindow({
    width: W,
    height: H,
    x: area.x + area.width - W - 24,
    y: area.y + area.height - H - 24,
    title: "Glimpse",
    icon: ICON,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true },
  });
  pill.setAlwaysOnTop(true, "floating");
  pill.on("moved", placeCopy);
  pill.once("ready-to-show", () => pill?.show());
  pill.webContents.on("did-finish-load", () => {
    pill?.webContents.send("glimpse:state", state);
    pill?.webContents.send("glimpse:settings", getSettings());
  });
  pill.on("closed", () => app.quit());
  pill.webContents.on("console-message", (e) => {
    if (e.level === "warning" || e.level === "error" || !app.isPackaged) log(`talk window ${e.level}: ${e.message}`);
  });
  void pill.loadURL(pageUrl("pill"));
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 600,
    height: 780,
    minWidth: 480,
    backgroundColor: getTheme(getSettings().theme).colors.bg, // no white flash before the page paints
    title: "Glimpse settings",
    icon: ICON,
    autoHideMenuBar: true,
    webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true },
  });
  void settingsWin.loadURL(pageUrl("settings"));
}

function registerHotkey(previous?: string) {
  if (previous) globalShortcut.unregister(previous);
  const key = getSettings().hotkey;
  try {
    if (!globalShortcut.register(key, toggleConversation)) {
      log(`could not register hotkey ${key}`);
    }
  } catch (err) {
    log(`invalid hotkey ${key}:`, err);
  }
}

// ---- IPC -------------------------------------------------------------------
function toggleConversation() {
  // After an error the button reads "Try again": restart rather than stop.
  if (active && (state.phase === "error" || state.phase === "needs-setup")) stopConversation();
  if (active) stopConversation();
  else void startConversation();
}

ipcMain.on("glimpse:toggle", toggleConversation);
ipcMain.on("glimpse:mic-ready", () => (micReady = true));
ipcMain.on("glimpse:mic-failed", (_e, message: string) => {
  micReady = false;
  log("microphone failed:", message);
  active = false;
  setPhase("error", { status: "I can't hear you: the microphone isn't working. Check that one is plugged in." });
});
ipcMain.on("glimpse:speech-start", () => {
  if (active && state.mic && state.phase === "listening") setPhase("hearing");
});
ipcMain.on("glimpse:speech-misfire", () => {
  if (state.phase === "hearing") setPhase("listening");
});
ipcMain.on("glimpse:interrupt", (_e, heard: string) => {
  if (!active) return;
  turn++;
  abortReply();
  interruptNote = heard
    ? `(They started talking while you were speaking, so your last answer was cut off. They heard: "${heard}")`
    : "(They started talking before you could answer.)";
  setPhase("hearing");
});
ipcMain.on("glimpse:utterance", (_e, audio: Float32Array) => {
  if (state.mic) void onUtterance(audio);
});
ipcMain.on("glimpse:playback-done", (_e, t: number) => {
  // "thinking" too: a reply can be silent (speech that wasn't meant for Glimpse).
  if (t === turn && active && ["speaking", "listening", "thinking"].includes(state.phase)) setPhase(afterSpeech);
});
ipcMain.on("glimpse:set-mic", (_e, on: boolean) => setMic(on));
ipcMain.on("glimpse:set-screen", (_e, on: boolean) => setScreen(on));
ipcMain.on("glimpse:open-settings", openSettings);
ipcMain.on("copy:write", (_e, text: string) => {
  clipboard.writeText(text);
  log(`copied ${text.length} chars`);
});
ipcMain.on("copy:close", closeCopy);
ipcMain.on("copy:height", (_e, h: number) => {
  copyHeight = Math.max(120, Math.min(Math.ceil(h), 460));
  placeCopy();
});
ipcMain.on("glimpse:quit", () => app.quit());

ipcMain.handle("settings:get", () => getSettings());
ipcMain.on("glimpse:theme-now", (e) => (e.returnValue = getSettings().theme));
ipcMain.handle("settings:update", (_e, patch: Partial<Settings>) => {
  const before = getSettings().hotkey;
  const themeBefore = getSettings().theme;
  const s = updateSettings(patch);
  if (!s.followScroll && liveSource) {
    // Stop watching the screen right away.
    liveSource = null;
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send("glimpse:untrack");
  }
  if (s.theme !== themeBefore) for (const w of BrowserWindow.getAllWindows()) w.webContents.send("glimpse:theme", s.theme);
  if (s.hotkey !== before) registerHotkey(before);
  if (state.phase === "needs-setup") setPhase(active ? "listening" : "off");
  pill?.webContents.send("glimpse:settings", s);
  return s;
});
ipcMain.handle("settings:set-key", (_e, key: string) => {
  setApiKey(key);
  if (state.phase === "needs-setup") setPhase(active ? "listening" : "off");
  return getSettings();
});
ipcMain.handle("settings:test", () => brain().testConnection());
ipcMain.handle("settings:providers", () => PROVIDER_INFO);
ipcMain.handle("settings:list-models", async (): Promise<{ ok: boolean; models: string[]; message?: string }> => {
  const s = getSettings();
  const p = getProvider(s.provider);
  try {
    const models = p.kind === "anthropic" ? await listClaudeModels(getApiKey(), sendFetch) : await listOpenAIModels(s.baseURL, getApiKey(), sendFetch);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, models: [], message: `Couldn't load the list: ${err instanceof Error ? err.message : String(err)}` };
  }
});
ipcMain.handle("sent-log:count", () => sentLogCount());
ipcMain.handle("sent-log:open", () => shell.openPath(sentLogFolder()));
ipcMain.handle("sent-log:clear", () => {
  clearSentLog();
  log("deleted the privacy log");
  return sentLogCount();
});
ipcMain.handle("settings:preview-voice", async (_e, voice: string, speed: number) => {
  const audio = await speech.synthesize("Hi! This is how I'll sound when I help you.", voice, speed);
  pill?.webContents.send("glimpse:audio", { turn: -1, text: "", last: true, ...audio } satisfies AudioChunk);
});

// ---- helpers ---------------------------------------------------------------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean) {
  while (!cond()) await sleep(50);
}

async function runDevFlags() {
  if (DEMO) {
    await startConversation();
    await sleep(5000);
    const d = screen.getPrimaryDisplay();
    const cx = d.bounds.width / 2;
    const cy = d.bounds.height / 2;
    const shot = { width: d.bounds.width, height: d.bounds.height, display: d } as Screenshot;
    showMarks(
      [
        { type: "arrow", x: cx - 260, y: cy, label: "Click here" },
        { type: "box", x: cx - 60, y: cy - 40, width: 240, height: 80, label: "Your messages" },
        { type: "circle", x: cx + 360, y: cy, radius: 40 },
      ],
      shot,
    );
    const t = turn;
    say(t, "This is a demo. See the arrow, the box and the circle I drew?");
    say(t, "", true);
  }
  if (DEBUG_ASKS.length) {
    await startConversation();
    for (const text of DEBUG_ASKS) {
      await sleep(4500);
      await runTurn(++turn, text);
    }
  }
}

// ---- app lifecycle ---------------------------------------------------------
app.whenReady().then(async () => {
  protocol.handle("glimpse", (req) => {
    const path = normalize(join(RENDERER_DIR, decodeURIComponent(new URL(req.url).pathname)));
    if (!path.startsWith(RENDERER_DIR + sep)) return new Response("not found", { status: 404 });
    return net.fetch(pathToFileURL(path).toString());
  });

  // Only the microphone (never the camera) may be used, and only by our own pages;
  // the screen only by the overlay, as below.
  /** May the overlay watch the screen right now (marks showing, Screen on)? */
  const overlayMayWatch = (wc: Electron.WebContents | null) =>
    !!wc && wc === overlay?.webContents && marksShown && state.screen && getSettings().followScroll && !!liveSource;
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const types = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
    if (permission === "display-capture") return callback(overlayMayWatch(wc));
    callback(permission === "media" && types.every((t) => t === "audio")); // the microphone, in the talk window
  });
  // The overlay's live view of the screen, so marks come back in place after a scroll:
  // only for the overlay, only while marks are showing and screen sharing is on,
  // and only the display the marks are on. It is never recorded or sent.
  session.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      const wc = request.frame ? webContents.fromFrame(request.frame) : undefined;
      const ok = overlayMayWatch(wc ?? null);
      if (!ok) {
        log("refused a screen view request");
        return callback({});
      }
      callback({ video: liveSource! });
    },
    { useSystemPicker: false },
  );
  session.defaultSession.setPermissionCheckHandler((wc, permission) =>
    permission === "display-capture" ? overlayMayWatch(wc) : permission === "media",
  );

  // Linux compositors need a moment before transparent windows work reliably.
  if (process.platform === "linux") await sleep(300);
  createPill();
  ensureOverlay(screen.getPrimaryDisplay()); // ready ahead of the first marks
  registerHotkey();

  // Start loading the speech models right away so they're ready when needed.
  speech.ready().catch((err) => log("models failed to load:", err));
  void runDevFlags();
});

app.on("child-process-gone", (_e, d) => log(`child process gone: ${d.type} ${d.name ?? ""} ${d.reason} (${d.exitCode})`));
app.on("render-process-gone", (_e, _wc, d) => log(`window process gone: ${d.reason} (${d.exitCode})`));

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  speech.dispose();
});
app.on("window-all-closed", () => app.quit());
