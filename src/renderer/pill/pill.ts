// The talk window: the big button, the microphone (with voice-activity
// detection, so the person just talks), and playback of Claude's voice.
import { MicVAD } from "@ricky0123/vad-web";
import type { AudioChunk, Phase, Settings, UiState } from "../../shared/types";
import { followTheme } from "../shared/theme";

followTheme();

const g = window.glimpse;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const card = document.querySelector<HTMLElement>(".card")!;
const statusEl = $("status");
const captionEl = $("caption");
const heardEl = $("heard");
const labelEl = $("talk-label");
const progressEl = $("progress");
const barEl = $("bar");

let phase: Phase = "off";
let settings: Settings | null = null;

// ---- UI --------------------------------------------------------------------
const LABEL: Record<Phase, string> = {
  off: "Talk",
  loading: "Wait…",
  listening: "Stop",
  hearing: "Stop",
  thinking: "Stop",
  speaking: "Stop",
  "needs-setup": "Try again",
  error: "Try again",
};

function render(s: UiState) {
  phase = s.phase;
  card.dataset.phase = s.phase;
  labelEl.textContent = LABEL[s.phase];
  if (s.phase !== "speaking") {
    statusEl.textContent = s.status;
    statusEl.hidden = false;
    captionEl.textContent = "";
  }
  heardEl.textContent = s.heard && s.phase !== "off" ? `You: “${s.heard}”` : "";
  const showProgress = s.phase === "loading" && s.progress !== undefined && s.progress < 1;
  progressEl.hidden = !showProgress;
  if (showProgress) barEl.style.width = `${Math.round(s.progress! * 100)}%`;
}

function showCaption(text: string) {
  statusEl.hidden = true;
  captionEl.textContent = text;
}

// ---- privacy switches ----------------------------------------------------------
const micBtn = $("mic");
const screenBtn = $("screen");
let micAllowed = false; // the microphone starts off; only the person turns it on

function renderSwitches(s: UiState) {
  micAllowed = s.mic;
  micBtn.setAttribute("aria-pressed", String(s.mic));
  $("mic-label").textContent = s.mic ? "Mic on" : "Mic off";
  screenBtn.setAttribute("aria-pressed", String(s.screen));
  $("screen-label").textContent = s.screen ? "Sharing screen" : "Not sharing";
}

micBtn.addEventListener("click", () => g.setMic(micBtn.getAttribute("aria-pressed") !== "true"));
screenBtn.addEventListener("click", () => g.setScreen(screenBtn.getAttribute("aria-pressed") !== "true"));
g.onLooked(() => {
  screenBtn.classList.remove("looked");
  void screenBtn.offsetWidth; // restart the animation
  screenBtn.classList.add("looked");
  $("screen-label").textContent = "Looked just now";
  setTimeout(() => {
    if (screenBtn.getAttribute("aria-pressed") === "true") $("screen-label").textContent = "Sharing screen";
  }, 2500);
});

$("talk").addEventListener("click", () => g.toggle());
$("settings").addEventListener("click", () => g.openSettings());
$("quit").addEventListener("click", () => g.quit());

// ---- Claude's voice ----------------------------------------------------------
const audioCtx = new AudioContext();
let queue: AudioChunk[] = [];
let playingTurn = 0;
let current: AudioBufferSourceNode | null = null;
let currentText = "";
let heardSoFar = ""; // what the person has heard of the current reply

const isPlaying = () => current !== null;

function stopAudio() {
  queue = [];
  if (current) {
    current.onended = null;
    try {
      current.stop();
    } catch {
      /* already stopped */
    }
    current = null;
  }
  currentText = "";
  onPlaybackChanged();
}

function enqueue(chunk: AudioChunk) {
  if (chunk.turn === -1) {
    playBuffer(chunk); // voice preview from settings
    return;
  }
  if (chunk.turn < playingTurn) return;
  if (chunk.turn > playingTurn) {
    stopAudio();
    playingTurn = chunk.turn;
    heardSoFar = "";
  }
  queue.push(chunk);
  if (!isPlaying()) playNext();
}

function playBuffer(chunk: AudioChunk, onEnded?: () => void): AudioBufferSourceNode {
  void audioCtx.resume();
  const buffer = audioCtx.createBuffer(1, chunk.samples.length, chunk.sampleRate);
  buffer.copyToChannel(new Float32Array(chunk.samples), 0);
  const src = audioCtx.createBufferSource();
  src.buffer = buffer;
  src.connect(audioCtx.destination);
  if (onEnded) src.onended = onEnded;
  src.start();
  return src;
}

function playNext() {
  const chunk = queue.shift();
  if (!chunk) {
    onPlaybackChanged();
    return;
  }
  if (chunk.samples.length === 0) {
    if (chunk.last) g.playbackDone(chunk.turn);
    playNext();
    return;
  }
  currentText = chunk.text;
  showCaption(chunk.text);
  const src = playBuffer(chunk, () => {
    if (current !== src) return;
    current = null;
    heardSoFar = `${heardSoFar} ${chunk.text}`.trim();
    currentText = "";
    if (chunk.last) g.playbackDone(chunk.turn);
    playNext();
  });
  current = src;
  onPlaybackChanged();
}

g.onAudio(enqueue);
g.onStopAudio(stopAudio);

// ---- the microphone ------------------------------------------------------------
let vad: MicVAD | null = null;
let micOn = false;
let micStarting: Promise<void> | null = null;

// While Claude talks, only clear, sustained speech counts as interrupting
// (echo cancellation removes most of Claude's own voice, this catches the rest).
function onPlaybackChanged() {
  vad?.setOptions({ positiveSpeechThreshold: isPlaying() ? 0.85 : 0.5, negativeSpeechThreshold: isPlaying() ? 0.7 : 0.35 });
}

async function startMic() {
  if (micOn) return;
  if (micStarting) return micStarting;
  micStarting = (async () => {
    try {
      if (!vad) {
        vad = await MicVAD.new({
          model: "v5",
          baseAssetPath: "/vad/",
          onnxWASMBasePath: "/vad/",
          startOnLoad: false,
          positiveSpeechThreshold: 0.5,
          negativeSpeechThreshold: 0.35,
          redemptionMs: 1200, // allow short pauses mid-sentence
          preSpeechPadMs: 500,
          minSpeechMs: 350,
          getStream: () =>
            navigator.mediaDevices.getUserMedia({
              audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            }),
          onFrameProcessed: (p) => card.style.setProperty("--level", String(p.isSpeech)),
          onSpeechStart: () => {
            if (!isPlaying()) g.speechStart();
          },
          onSpeechRealStart: () => {
            if (isPlaying() && settings?.bargeIn) {
              const heard = `${heardSoFar} ${currentText}`.trim();
              stopAudio();
              g.interrupt(heard);
            }
          },
          onVADMisfire: () => g.speechMisfire(),
          onSpeechEnd: (audio) => {
            // Without barge-in, speech while Claude talks is ignored.
            if (isPlaying() && !settings?.bargeIn) return;
            g.utterance(audio);
          },
        });
      }
      await vad.start();
      micOn = true;
      onPlaybackChanged();
      g.micReady();
    } catch (err) {
      g.micFailed(err instanceof Error ? err.message : String(err));
    } finally {
      micStarting = null;
    }
  })();
  return micStarting;
}

async function stopMic() {
  if (micStarting) await micStarting;
  if (!micOn || !vad) return;
  micOn = false;
  await vad.pause();
  card.style.setProperty("--level", "0");
}

const MIC_PHASES: Phase[] = ["loading", "listening", "hearing", "thinking", "speaking"];

g.onState((s) => {
  render(s);
  renderSwitches(s);
  if (MIC_PHASES.includes(s.phase) && micAllowed) void startMic();
  else {
    void stopMic();
    if (s.phase === "off") stopAudio();
  }
});
g.onSettings((s) => (settings = s));
