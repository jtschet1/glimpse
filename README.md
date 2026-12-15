# Glimpse

**Talk to an AI while it looks at your screen.** Press the big button and ask
out loud: "Where do I turn on captions?", "Is this email a scam?", "Help me reply
to Linda." Glimpse answers out loud and points at things on your screen with
arrows, boxes, and circles, like a patient friend helping over a screen share.

**[Download Glimpse](#download)**: free, for Windows, Mac and Linux.

<p align="center">
  <img src="docs/talk-window.png" alt="The Glimpse window: a big Stop button, the reply as a caption, and Mic and Screen switches" width="420">
  &nbsp;
  <img src="docs/copy-box.png" alt="A copy box with a drafted email and a Copy button" width="380">
</p>

- **Made to be simple.** One big button. No typing, no menus. It's built for
  people who find computers confusing, and for the helper who sets it up for
  them.
- **You choose the AI.** Run a model on your own computer with Ollama or
  LM Studio, so nothing leaves it, or use Claude, OpenAI, Gemini, OpenRouter, or
  any OpenAI-compatible server.
- **Private by design.** The microphone and screen sharing start **off** every
  time and only turn on when you tap them: bright green means on, bright red
  means off. A green edge flashes every time Glimpse looks at the screen,
  speech recognition and the voice always run on your computer, and an
  optional log keeps a copy of exactly what was sent.
- **Free and open source** under the MIT license.

## Download

Click the link for your computer to download Glimpse 0.2.0:

| Your computer | Download | Then |
| --- | --- | --- |
| **Windows** 10 or 11 | **[Download for Windows](https://github.com/jtschet1/glimpse/releases/download/v0.2.0/Glimpse-Setup-0.2.0.exe)** | Double-click the file to install. |
| **Mac** with Apple silicon (M1 or later) | **[Download for Mac (Apple silicon)](https://github.com/jtschet1/glimpse/releases/download/v0.2.0/Glimpse-0.2.0-mac-arm64.dmg)** | Open it and drag Glimpse to Applications. |
| **Mac** with Intel | **[Download for Mac (Intel)](https://github.com/jtschet1/glimpse/releases/download/v0.2.0/Glimpse-0.2.0-mac-x64.dmg)** | Same as above. |
| **Linux**: Ubuntu, Debian, Mint, Pop!_OS | **[Download .deb](https://github.com/jtschet1/glimpse/releases/download/v0.2.0/glimpse_0.2.0_amd64.deb)** | `sudo apt install ./glimpse_0.2.0_amd64.deb` |
| **Linux**: other distributions | **[Download AppImage](https://github.com/jtschet1/glimpse/releases/download/v0.2.0/Glimpse-0.2.0-linux-x86_64.AppImage)** | Make it executable, then double-click it. |

Each download is about 150 to 190 MB. Older versions are on the
[Releases page](https://github.com/jtschet1/glimpse/releases).

Not sure which Mac you have? Apple menu → **About This Mac**: "Chip: Apple M…"
means Apple silicon, "Processor: Intel" means Intel.

### The first time you open it

Glimpse isn't signed with a paid Apple or Microsoft certificate yet, so your
computer will be cautious the first time:

- **Windows:** if a blue "Windows protected your PC" box appears, click
  **More info**, then **Run anyway**.
- **Mac:** if macOS says it can't check Glimpse, open **System Settings →
  Privacy & Security**, scroll down, and click **Open Anyway** next to Glimpse.
  (If it says the app "is damaged", run `xattr -cr /Applications/Glimpse.app`
  in Terminal, then open it again.)
- **Mac permissions:** allow the **microphone** when asked. To let Glimpse see
  the screen, turn Glimpse on under **System Settings → Privacy & Security →
  Screen & System Audio Recording**, then quit and reopen Glimpse. Glimpse
  reminds you if this is missing.

On first start Glimpse downloads its speech models (about 390 MB, once). After
that it starts in a few seconds and speech works offline.

## Set it up

Click the **settings** button (top right of the Glimpse window), choose an AI
under **AI provider**, pick a model, and click **Test connection**. Under
**Look** you can pick one of six color palettes (Aurora, Ember, Verdant,
Graphite, Glacier, Sakura). That's it: from then on, the big button is all
anyone needs.

| Provider | What you need | |
| --- | --- | --- |
| **Ollama** (on your computer) | [Ollama](https://ollama.com) 0.7 or newer and a vision model, e.g. `ollama pull qwen2.5vl:7b` | Free and fully private. A 7B model runs well on a graphics card with 8 GB or more. |
| **LM Studio** (on your computer) | [LM Studio](https://lmstudio.ai) with a vision model loaded and its local server started | Free and fully private. |
| **Claude** (Anthropic) | An API key from [console.anthropic.com](https://console.anthropic.com) | The most accurate pointing so far. |
| **OpenAI** | An API key from [platform.openai.com](https://platform.openai.com) | Choose a model that accepts images. |
| **Google Gemini** | An API key from [Google AI Studio](https://aistudio.google.com) | |
| **OpenRouter** | An API key from [openrouter.ai](https://openrouter.ai) | One key, many models. |
| **Other** | The server's address, and a key if it needs one | Anything with an OpenAI-style `/v1/chat/completions` endpoint: llama.cpp, vLLM, a company gateway… |

The model must be able to **see images**. **Load model list** shows what your
provider offers. Small local models describe the screen well, but their arrows
land less precisely than the big cloud models'.

Cloud providers bill the account the key belongs to; each question sends one
screenshot. Keys are stored encrypted on your computer, one per provider.

## Use it

| | |
| --- | --- |
| **The orb** | Start or stop a conversation. Then just talk; there's nothing to hold down. It breathes while listening, follows your voice, and swirls quickly while thinking. |
| **Mic** | Off (red) when Glimpse opens. Tap it to let Glimpse hear you (green, with a blinking dot), tap again to stop. |
| **Screen** | Off (red) when Glimpse opens. Tap it to let Glimpse see your screen (green). A green edge flashes each time Glimpse looks. Turning it off also starts a fresh conversation, so nothing Glimpse saw before is ever sent again. |
| **Interrupt** | Start talking while Glimpse is speaking and it stops to listen. |
| **Copy box** | When you ask for something to type (an email, a search, a command), Glimpse puts it in a box. Click **Copy**, click where it goes, and paste with <kbd>Ctrl</kbd>+<kbd>V</kbd> (<kbd>⌘</kbd>+<kbd>V</kbd> on a Mac). |
| **Shortcut** | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>G</kbd> (<kbd>⌘</kbd>+<kbd>⌥</kbd>+<kbd>G</kbd> on a Mac) starts and stops Glimpse from anywhere. Change it in settings. |
| **Settings** | AI provider, color palette, voice, speaking speed, interruptions, whether marks come back after a scroll, privacy check. |
| **Power button** | Quit Glimpse. |

When Glimpse points something out, it draws it on your screen like a glowing
marker: arrows, boxes and circles appear stroke by stroke, then fade after a
while or when you ask something new. If you scroll or move the window, the
marks step aside while it moves and come back on what they point at once it's
still (or stay hidden while it's out of view). To do that, Glimpse keeps an eye
on the screen while marks are showing and Screen is on. That happens entirely
on your computer: nothing from it is sent anywhere or saved, and it stops the
moment the marks go away or you turn Screen off. (On a Mac, the
screen-recording icon in the menu bar shows while it runs.) If you'd rather
Glimpse only ever looks when you ask it something, turn off **Put marks back
after I scroll** in Settings; marks then stay where they were drawn.

Glimpse also watches out for common scams (fake virus warnings, gift-card
requests, "call this number") and calmly says so. The mic stays on during a
conversation, so Glimpse is told to stay quiet when what it heard clearly
wasn't meant for it, like the TV.

### Check what was sent

Turn on **Keep a copy of everything sent to the AI** in settings. Every request
is then saved as it leaves Glimpse (the exact screenshot and words, never your
key) and **Open folder** shows them. Copies are deleted after 7 days.

## How it works

```
 microphone ──► voice detection ──► Whisper (on your computer) ──► "where's the settings button?"
                                                                          │
 screen ──────────────► screenshot of the screen you're looking at ───────┤
                                                                          ▼
                                       the AI you chose (cloud or local) answers:
                                       { say: "Click the gear I circled.", marks: [...], copy: {...} }
                                              │                    │                  │
                Kokoro voice (on your computer) ◄┘   see-through overlay ◄┘    copy box ◄┘
                speaks sentence by sentence          draws arrow/box/circle    text to paste
```

Only the transcribed words and the screenshot go to the AI, and with Ollama or
LM Studio those never leave your computer either. The reply streams in and is
spoken one sentence at a time while the AI is still writing the rest.

## Known limitations

- **Linux needs an X11 session.** Wayland (the default on recent Ubuntu and
  Fedora) handles screen capture, see-through windows and global shortcuts
  differently; at the login screen, choose "Ubuntu on Xorg" or similar.
- **Mac and Windows builds are new** and less tested than Linux. Please
  [report problems](https://github.com/jtschet1/glimpse/issues).
- **English only** for now (speech recognition and the voice).
- On several monitors, Glimpse looks at the one with the mouse pointer.

## Build it yourself

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/jtschet1/glimpse.git
cd glimpse
npm install
npm run dev
```

| Command | |
| --- | --- |
| `npm run dev` | Run with hot reloading |
| `npm run typecheck` | Check types |
| `npm run dist:linux` | Build the `.deb` and AppImage into `dist/` |
| `npm run dist:win` | Build the Windows installer (run on Windows) |
| `npm run dist:mac` | Build the Mac disk images (run on a Mac) |

Every push to `main` builds all three platforms on GitHub Actions, and the
installers are attached to each run. Pushing a version tag (`git tag v0.2.0 &&
git push origin v0.2.0`) also publishes a release with them, once all three
builds pass, using the notes in `docs/releases/<tag>.md`.

Handy flags for testing (after `--` in dev mode, or on the installed app):

- `--demo` draws sample marks and speaks a test line, with no AI needed.
- `--ask "where is the settings button"` (repeatable) runs a turn with typed
  text instead of the microphone.

### Where things are

| Path | |
| --- | --- |
| `src/main/index.ts` | App lifecycle, windows, conversation state, permissions |
| `src/main/providers.ts` | The AI providers and their screenshot sizes |
| `src/main/brain.ts` | What every provider shares: the turn interface, streaming speech, mark checks |
| `src/main/claude.ts` | Claude adapter (Anthropic API, `respond` tool, prompt caching) |
| `src/main/openai-compat.ts` | Adapter for OpenAI-compatible APIs and local servers |
| `src/main/prompt.ts` | System prompt and the reply format |
| `src/main/capture.ts` | Screenshots, image-size math, and the screen the overlay may watch |
| `src/main/sent-log.ts` | The optional log of everything sent |
| `src/main/speech.ts`, `speech-worker.ts` | Whisper and Kokoro, each in its own process |
| `src/renderer/pill/` | The talk window: button, switches, mic, voice detection, playback |
| `src/renderer/overlay/` | The click-through drawing layer, and `tracker.ts`, which puts marks back on what they point at after a scroll |
| `src/renderer/copy/` | The copy box |
| `src/renderer/settings/` | The settings page |
| `src/shared/themes.ts`, `src/renderer/shared/` | The color palettes and the styles every window shares |
| `stubs/sharp/` | Stand-in for an image library the speech models never use, so no per-platform image code has to ship |

## Contributing

Bug reports, ideas and pull requests are welcome. See
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Johann Tschetter

Glimpse uses [Whisper](https://github.com/openai/whisper) and
[Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) via
[Transformers.js](https://github.com/huggingface/transformers.js), and
[Silero VAD](https://github.com/snakers4/silero-vad) via
[vad-web](https://github.com/ricky0123/vad). It is not affiliated with
Anthropic, OpenAI, Google, or any AI provider.
