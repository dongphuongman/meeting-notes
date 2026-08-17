# AI Meeting Notes

> Record a meeting, get a speaker-labelled transcript and an AI summary.

```
🎙 Record  →  📝 Transcribe  →  🤖 Summarise  →  📋 Export
   │             │                 │              │
 mic /       Soniox            Qwen / Kimi      Markdown
 system      real-time         (your key)       to clipboard
 audio       (your key)
```

## Where your data goes

Being precise about this, because it's the thing people care about most:

- **Stays on your machine:** the audio file, the transcript, speaker names,
  meeting metadata, and exports. Everything lives under your user data folder.
  Nothing is uploaded to us — there is no "us", the app has no backend.
- **Leaves your machine:** audio is streamed to **Soniox** for transcription,
  and the finished transcript is sent to **Qwen or Kimi** for summarisation.
  Both use your own API keys.

If you need transcription that never touches a network, that's an offline
provider we haven't built yet — see `docs/ARCHITECTURE.md`.

## Features

| Feature | Description |
| --- | --- |
| 🎙 Audio capture | Microphone on all platforms. System audio on Windows; macOS needs a virtual device, Linux uses a PulseAudio monitor source |
| 🗣 Speaker labels | Soniox diarization separates speakers; rename them with a click |
| 📡 Live transcript | Provisional text appears as you talk, then firms up into confirmed text |
| 🤖 AI summary | Decisions and action items, generated after you stop — in the interface language (Vietnamese or English) |
| 💾 Crash-safe | Transcript is appended to disk the moment each line is confirmed, and the raw audio is always kept |
| 📋 Export | Copy the whole meeting as formatted Markdown |
| 🌐 Bilingual | English / Vietnamese interface |

## Requirements

- Node.js 22+ (Electron 43 bundles Node 22)
- A [Soniox](https://console.soniox.com) API key — required for transcription
- A Qwen or Kimi API key — optional, only for summaries

No ffmpeg, no Python.

## Install

```bash
git clone <repo>
cd meeting-notes
npm install
npm run dev
```

## Build

```bash
npm run build        # .exe / .dmg / .AppImage in /release
```

## Configure

Open **Settings**, paste your Soniox key, and optionally a Qwen or Kimi key.
Keys are stored through your operating system's credential store — Keychain on
macOS, DPAPI on Windows, libsecret on Linux. If no credential store is
available, the app tells you rather than quietly writing the key in plain text.

## Tech stack

```
Audio capture     AudioWorklet → PCM s16le / 16 kHz / mono
Transcription     Soniox stt-rt-v5 (WebSocket, speaker diarization)
Summarisation     Qwen / Kimi (your key)
Frontend          Vue 3 (Single-File Components), plain CSS, small hand-rolled router
Desktop           Electron 43 (main ESM, sandboxed CJS preload)
Storage           Append-only JSONL + WAV, per meeting, on local disk
Secrets           Electron safeStorage (OS credential store)
```

## Known limitations

- System audio on macOS needs BlackHole or a similar virtual device.
- If the network drops mid-meeting, that stretch of transcript is lost. The
  audio recording is not — you can transcribe it again afterwards.
- Soniox caps a single stream at 300 minutes; the app rotates the connection
  before that, but very long meetings may show a brief reconnect.

## License

MIT
