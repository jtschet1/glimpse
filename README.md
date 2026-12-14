# Glimpse

Talk to an AI while it looks at your screen. Press the big button and just talk.
Glimpse answers out loud and points at things on your screen with arrows, boxes,
and circles, like a patient friend helping over a screen share. When you need to
type something longer (an email, a search, some code), it puts the text in a
box with a Copy button.

You choose the AI: Claude, OpenAI, Gemini, OpenRouter, any OpenAI-compatible
server, or a model running on your own computer with Ollama or LM Studio. With a
local model, nothing leaves the computer: speech, screenshots and the AI all run
on it.

## How it works

```
 microphone ──► voice detection ──► Whisper (local) ──► "where's the settings button?"
                                                              │
 screen ──────────► screenshot of the screen you're looking at ┤
                                                              ▼
                               the AI you chose (cloud or local) answers:
                               { say: "Click the gear I circled.", marks: [...], copy: {...} }
                                     │                    │                    │
                   Kokoro voice (local) ◄┘      see-through overlay ◄┘     copy box ◄┘
                   speaks sentence by sentence  draws arrow/box/circle     text to paste
```

- **Hands-free.** Voice detection (Silero) notices when you start and stop
  talking, so there's no button to hold. You can interrupt just by talking.
- **Private speech.** Speech-to-text (Whisper) and the voice (Kokoro) always run
  on the computer. Only the transcribed words and a screenshot go to the AI.
- **Mute and stop sharing.** The **Mic** and **Screen** switches work like a
  video call's. Each screenshot flashes a blue edge around the screen so you
  always know when Glimpse looked.
- **Fast replies.** The spoken text streams in and is read aloud one sentence at
  a time, while the AI is still writing the rest.
- **Looks out for you.** It's told to recognise common scams (fake virus pop-ups,
  gift-card requests, "call this number") and calmly warn you.
- **Ignores the TV.** The mic is always on, so the AI is told to stay quiet when
  what it heard clearly wasn't meant for it.

## Install on Linux

Build the installers (needs Node 22 or newer):

```bash
npm install
npm run dist:linux
```

This makes two files in `dist/`:

- `glimpse_0.1.0_amd64.deb` for Ubuntu, Pop!_OS, Debian and friends. Install it
  with `sudo apt install ./dist/glimpse_0.1.0_amd64.deb`. Glimpse then appears
  in the app launcher with its icon.
- `Glimpse-0.1.0.AppImage` runs on most other distributions without
  installing: make it executable and double-click it.

The first start downloads the speech models (about 390 MB) into the app's data
folder. After that, Glimpse starts in a few seconds and speech works offline.

## Choose the AI

Open settings (the gear on the Glimpse window) and pick a provider under
**AI provider**, then a model, and press **Test connection**.

| Provider | What you need | Notes |
| --- | --- | --- |
| Ollama (on this computer) | [Ollama](https://ollama.com) and a vision model, e.g. `ollama pull qwen2.5vl:7b` (needs Ollama 0.7 or newer) | Fully local and free. A 7B model wants a GPU with about 8 GB. |
| LM Studio (on this computer) | LM Studio with a vision model loaded and its local server started | Fully local and free. |
| Claude (Anthropic) | An API key from console.anthropic.com, or `ant auth login` | The most accurate pointing in testing so far. |
| OpenAI | An API key from platform.openai.com | Pick a model that accepts images. |
| Google Gemini | An API key from Google AI Studio | Positions use Gemini's 0 to 1000 scale. |
| OpenRouter | An API key from openrouter.ai | One key, many models. |
| Other | The server's address, and a key if it needs one | Anything with an OpenAI-style `/v1/chat/completions`. |

**Load model list** asks the provider which models it offers. The model must be
able to see images; text-only models can't help with the screen. Smaller local
models are good at describing the screen, but their arrows land less precisely
than the big cloud models'.

Keys are stored encrypted on the computer, one per provider. Cloud providers
bill the account the key belongs to; each question sends one screenshot.

## Using it

- **Big button:** start or stop talking. It glows green while listening, turns
  amber while thinking, and shows captions of what Glimpse says.
- **Mic / Screen:** turn the microphone or screen sharing off and on.
- **Copy box:** appears with text to paste; click **Copy**, then paste with
  <kbd>Ctrl</kbd>+<kbd>V</kbd>. It fades a few seconds after copying.
- **Keyboard:** <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>G</kbd> starts and stops it
  (you can change this in settings).
- **Settings** (gear): AI provider and model, voice, speaking speed, whether you
  can interrupt by talking, and the privacy check.
- **Quit:** the power button next to the gear.

### Privacy check

Settings has **Keep a copy of everything sent to the AI**. While it's on, every
request is saved as it leaves Glimpse (the exact screenshot and words) in the
app's data folder under `sent-to-ai/`, and **Open folder** shows them. Copies are
deleted after 7 days. API keys are never saved.

## Development

```bash
npm install
npm run dev          # hot-reloading dev mode
npm run typecheck
npm run build && npm start   # production build, without packaging
```

Handy flags (pass to `electron .` after `npm run build`, or to the AppImage):

- `--demo` draws sample marks and speaks a test line, without needing an AI.
- `--ask "where is the settings button"` (repeatable) runs a turn with typed
  text instead of the microphone.

`scripts/dev/try-speech.mjs` checks the local speech models' speed outside the app.

### Layout

| Path | What it does |
| --- | --- |
| `src/main/index.ts` | App lifecycle, windows, conversation state, IPC |
| `src/main/providers.ts` | The AI providers Glimpse offers, and their screenshot sizes |
| `src/main/brain.ts` | What every provider adapter shares: turn interface, streaming speech, mark checks |
| `src/main/claude.ts` | Claude adapter (Anthropic API, `respond` tool, prompt caching) |
| `src/main/openai-compat.ts` | Adapter for OpenAI-compatible APIs and local servers (JSON replies) |
| `src/main/prompt.ts` | System prompt and the reply format |
| `src/main/capture.ts` | Screenshots and the image-size math |
| `src/main/sent-log.ts` | The optional privacy log of everything sent |
| `src/main/speech.ts`, `speech-worker.ts` | Whisper and Kokoro, each in its own process |
| `src/renderer/pill/` | The talk window: button, switches, mic, voice detection, playback |
| `src/renderer/overlay/` | The click-through drawing layer |
| `src/renderer/copy/` | The copy box |
| `src/renderer/settings/` | The settings page |

## Status

Working and packaged on Linux (X11). Not yet done:

- Wayland sessions (screen capture, the click-through overlay, and the global
  shortcut all work differently there).
- Installers for Windows and macOS (macOS also needs its Screen Recording
  permission), ideally with the speech models bundled so there's no first-run
  download.
- Measuring how well each provider's models point at things.
- A real-world tune of interruption and background-noise handling.
