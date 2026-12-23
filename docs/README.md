# AI Meeting Notes

> Record a meeting, get a speaker-labelled transcript and an AI summary.

```
🎙 Record  →  📝 Transcribe   →  🤖 Summarise    →  📋 Export
   │             │                  │                 │
 mic /       Soniox (cloud)      Qwen / Kimi /      Markdown
 system         — or —           any OpenAI-        to clipboard
 audio       Whisper (local)     compatible LLM
             /OpenAI-compat.     (cloud or local)
```

Both the transcription and the summary step are **pluggable**: use the cloud
defaults, or point them at local / OpenAI-compatible endpoints you control.

## Where your data goes

Being precise about this, because it's the thing people care about most:

- **Always stays on your machine:** the audio file, the transcript, speaker
  names, meeting metadata, and exports. Everything lives under your user data
  folder. Nothing is uploaded to us — there is no "us", the app has no backend.
- **Depends on your transcription provider:**
  - **Soniox (default):** audio is streamed to Soniox over the network.
  - **Whisper / OpenAI-compatible (local):** point it at a Whisper server on
    your own machine (e.g. `faster-whisper-server` on `localhost:8000`) and the
    audio **never leaves your machine**.
- **Summaries:** the finished transcript is sent to **Qwen or Kimi** by default
  (your key). Point the LLM endpoint at a local API (Ollama / LM Studio) to keep
  that on-device too.

Run **Whisper local + a local LLM** and the whole pipeline is offline. See
`docs/ARCHITECTURE.md` for the exact network boundaries.

## Features

| Feature | Description |
| --- | --- |
| 🎙 Audio capture | Microphone on all platforms. System audio on Windows; macOS needs a virtual device, Linux uses a PulseAudio monitor source |
| 🔀 Pluggable ASR | **Soniox** (cloud, real-time, speaker labels) or **Whisper / OpenAI-compatible** (batch — self-host locally for an offline pipeline) |
| 🗣 Speaker labels | Soniox diarization separates speakers; rename them with a click (Whisper is single-speaker) |
| 📡 Live transcript | With Soniox, provisional text appears as you talk, then firms up into confirmed text |
| 🤖 AI summary | Decisions and action items, generated after you stop — in the interface language (Vietnamese or English) |
| 💾 Crash-safe | Transcript is appended to disk the moment each line is confirmed, and the raw audio is always kept |
| 📋 Export | Copy the whole meeting as formatted Markdown |
| 🌐 Bilingual | English / Vietnamese interface |

## Tags, pinning, filtering and sorting

- **Tags:** open a meeting on the **Review** page, type a tag and press Enter or
  **Add tag**; press ✕ on a tag to remove it. Up to 10 tags per meeting, 30
  characters each. Tags that differ only in letter case count as the same tag.
- **Pin:** on the **History** page, **Pin** keeps a meeting at the top of the
  list; **Unpin** releases it.
- **Filter:** on History, search by title and/or pick one tag; **All** clears the
  tag filter.
- **Sort:** newest, oldest or longest first. Pinned meetings stay on top. Filter
  and sort reset when you leave the page.

## Requirements

- Node.js 22+ (Electron 43 bundles Node 22)
- **For transcription, one of:**
  - A [Soniox](https://console.soniox.com) API key (cloud), **or**
  - A local Whisper server exposing OpenAI's `/v1/audio/transcriptions`
    (e.g. [`faster-whisper-server`](https://github.com/fedirz/faster-whisper-server))
- A Qwen or Kimi API key — optional, only for summaries (or a local LLM endpoint)

No ffmpeg, no Python (the app itself; a local Whisper server has its own deps).

## Install

```bash
git clone https://github.com/dongphuongman/meeting-notes
cd meeting-notes
npm install
npm run dev
```

## Build

```bash
npm run build        # .exe / .dmg / .AppImage in /release
```

## Configure

Open **Settings**:

1. **Transcription (ASR):** pick **Soniox** (paste your Soniox key) or
   **Whisper / OpenAI-compatible** (set the endpoint + model; a key is optional —
   local servers need none, cloud endpoints do).
2. **Summary (optional):** paste a Qwen or Kimi key, or point the LLM endpoint at
   a local API.

Keys are stored through your operating system's credential store — Keychain on
macOS, DPAPI on Windows, libsecret on Linux. If no credential store is available,
the app tells you rather than quietly writing the key in plain text. Keys never
reach the renderer.

> **Qwen ASR:** DashScope's "OpenAI-compatible" mode uses `/chat/completions`, not
> `/v1/audio/transcriptions`, so it won't work with the Whisper provider directly.
> Self-host a Qwen3-ASR server that speaks the transcriptions API instead. See
> `docs/HUONG-DAN-CAI-DAT.md`.

## Tech stack

```
Audio capture     AudioWorklet → PCM s16le / 16 kHz / mono
Transcription     Soniox stt-rt-v5 (WebSocket, streaming, diarization)
                  — or — Whisper via OpenAI /v1/audio/transcriptions (batch)
Summarisation     Qwen / Kimi / any OpenAI-compatible LLM (your key)
Frontend          Vue 3 (Single-File Components), plain CSS, small hand-rolled router
Desktop           Electron 43 (main ESM, sandboxed CJS preload)
Storage           Append-only JSONL + WAV, per meeting, on local disk
Secrets           Electron safeStorage (OS credential store)
```

## Known limitations

- System audio on macOS needs BlackHole or a similar virtual device.
- If the network drops mid-meeting (cloud ASR), that stretch of transcript is
  lost. The audio recording is not — you can transcribe it again afterwards.
- Soniox caps a single stream at 300 minutes; the app rotates the connection
  before that, but very long meetings may show a brief reconnect.
- Whisper is batch, so there's no live provisional text and no speaker labels
  (every segment is attributed to one speaker).

## License

MIT
