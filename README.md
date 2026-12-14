# Glimpse

Talk to Claude while it looks at your screen. Press the big button and just talk.
Claude answers out loud and points at things on your screen with arrows, boxes,
and circles, like a patient friend helping over a screen share.

It's built so someone who isn't comfortable with computers (your grandmother, say)
only ever needs the one big button. Everything else is a one-time setup for
whoever installs it.

## How it works

```
 microphone ──► voice detection ──► Whisper (local) ──► "where's the settings button?"
                                                              │
 screen ──────────► screenshot of the screen she's looking at ─┤
                                                              ▼
                                   Claude (claude-opus-5-5) calls one tool, respond:
                                   { say: "See the gear I circled?", marks: [...] }
                                          │                         │
                         Kokoro voice (local) ◄┘                         └► see-through overlay
                         speaks sentence by sentence                     draws arrow/box/circle
```

- **Hands-free.** Voice detection (Silero) notices when she starts and stops
  talking, so there's no button to hold. She can interrupt Claude just by talking.
- **Private speech.** Speech-to-text (Whisper) and the voice (Kokoro) run on
  the computer. Only the transcribed words and a screenshot go to Claude.
- **Fast replies.** Claude's spoken text streams in and is read aloud one
  sentence at a time, while Claude is still writing the rest.
- **Accurate pointing.** Screenshots are sent at exactly the size Claude reads
  them, so the coordinates Claude returns map straight back onto the screen.
- **Looks out for her.** The prompt tells Claude to recognise common scams (fake
  virus pop-ups, gift-card requests, "call this number") and calmly warn her.
- **Ignores the TV.** The mic is always on, so Claude is told to stay quiet when
  what it heard clearly wasn't meant for it.

## Install on Linux (for the helper)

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

Then connect it to Claude in one of these ways:

1. Run `ant auth login` once on that computer (it signs in with a Claude
   Console account; no key to copy), **or**
2. Open settings (the small gear on the Glimpse window), paste an Anthropic API
   key, and press **Test connection**. The key is stored encrypted on that
   computer. Setting `ANTHROPIC_API_KEY` in the environment also works.

The first start downloads the speech models (about 390 MB) into the app's data
folder. After that, Glimpse starts in a few seconds and speech works offline.

Each question sends one screenshot to Claude, which bills the API account you
connected.

## Using it

- **Big button:** start or stop talking with Claude. When it's on, the button
  glows green while listening, turns amber while Claude thinks, and shows
  captions of what Claude says.
- **Keyboard:** <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>G</kbd> starts and stops it
  (you can change this in settings).
- **Settings** (gear icon): API key, voice, speaking speed, whether she can
  interrupt by talking, and how carefully Claude thinks (Quick is best for
  conversation).

## Development

```bash
npm install
npm run dev          # hot-reloading dev mode
npm run typecheck
npm run build && npm start   # production build, without packaging
```

Handy flags (pass to `electron .` after `npm run build`, or to the AppImage):

- `--demo` draws sample marks and speaks a test line, without needing Claude.
- `--ask "where is the settings button"` (repeatable) runs a turn with typed
  text instead of the microphone.

`scripts/dev/try-speech.mjs` checks the local speech models' speed outside the app.

### Layout

| Path | What it does |
| --- | --- |
| `src/main/index.ts` | App lifecycle, windows, conversation state, IPC |
| `src/main/claude.ts` | The conversation with Claude: streaming, sentence splitting, tool results |
| `src/main/prompt.ts` | System prompt and the `respond` tool |
| `src/main/capture.ts` | Screenshots and the image-size math |
| `src/main/speech.ts`, `speech-worker.ts` | Whisper and Kokoro, each in its own process |
| `src/renderer/pill/` | The talk window: button, mic, voice detection, playback |
| `src/renderer/overlay/` | The click-through drawing layer |
| `src/renderer/settings/` | The helper's settings page |

## Status

Working and packaged on Linux (X11). Not yet done:

- Wayland sessions (screen capture, the click-through overlay, and the global
  shortcut all work differently there).
- Installers for Windows and macOS (macOS also needs its Screen Recording
  permission), ideally with the speech models bundled so there's no first-run
  download.
- A real-world tune of interruption and background-noise handling.
