# Kiến trúc v2 — Local-first, ASR cắm được (Soniox / Whisper)

## Ranh giới: cái gì local, cái gì lên mạng

Đây là điều bản v1 nói sai và v2 phải nói đúng. Với **ASR cắm được**, ranh giới
mạng phụ thuộc provider người dùng chọn.

| Thành phần | Ở đâu |
|---|---|
| Thu âm (mic / system audio) | Máy người dùng |
| File ghi âm `audio.wav` | Máy người dùng, không bao giờ upload |
| Transcript, metadata, tên người nói | Máy người dùng (`userData/meetings/`) |
| Export Markdown | Máy người dùng |
| **Nhận dạng (ASR) — Soniox** (mặc định) | **Audio stream lên Soniox qua mạng** |
| **Nhận dạng (ASR) — Whisper local** | **Ở lại máy** (server tự host, vd `localhost:8000`) |
| **Nhận dạng (ASR) — endpoint đám mây khác** | Lên endpoint đó (tuỳ người dùng cấu hình) |
| **Tóm tắt AI** | **Qwen / Kimi — transcript lên mạng** (hoặc LLM local nếu trỏ endpoint local) |

README **phải** nói rõ: ở cấu hình mặc định audio lên Soniox và transcript lên
LLM. Chỉ khi dùng **Whisper local + LLM local** thì mới được nói "offline, dữ
liệu không rời máy".

## Lớp ASR: hai provider, một interface

Chỗ v1 không có: một ranh giới provider sạch. `ASRProvider` (`asr/types.ts`) là
interface **duy nhất** mà session/ipc/UI thấy — không phần nào biết provider nào
đang chạy.

| Provider | Kiểu | Kết nối | Partial? | Diarization? |
|---|---|---|---|---|
| `SonioxASR` (`asr/soniox.ts`) | streaming | WebSocket, token realtime | Có | Có (`speaker`) |
| `WhisperASR` (`asr/whisper.ts`) | batch | HTTP `/v1/audio/transcriptions` (OpenAI-compatible) | Không | Không (mọi segment `"1"`) |

- **Chọn provider**: `Settings.getASR()` lưu `{provider, endpoint, model}` (mặc
  định `soniox`, tương thích ngược). `index.ts` `makeAsr()` là **nơi duy nhất
  biết tên provider** → dựng đúng lớp. `createAsr` là async vì phải đọc cấu hình.
- **Whisper = BATCH**: buffer PCM theo cửa sổ (mặc định 5 s) → gói WAV trong bộ
  nhớ (`pcmToWav`) → `HttpTranscriber` POST multipart lên endpoint → phát
  `Segment`. Không có token tạm, không diarization. `baseMs` cộng dồn để timestamp
  liên tục qua các cửa sổ. Lỗi transcribe → `onError`, **không** dừng ghi (BB-1);
  `stop()` flush nốt cửa sổ cuối.
- **Key theo provider**: Soniox **bắt buộc** key; Whisper/OpenAI-compatible key
  **tuỳ chọn** (local không cần, đám mây cần). `StartConditions.requiresKey`
  (mặc định `true`) tách gate "thiếu key" khỏi tên provider — `index.ts`
  `getStartKey()` quyết theo provider, `ipc.ts`/`session.ts` không cần biết.
  Key ASR đám mây lưu ở kho khoá riêng `secrets-asr.json`.

## Luồng dữ liệu

```
renderer                          main process
────────                          ────────────
AudioContext(16 kHz)
  │ Float32
  ▼
pcm-worklet.js
  │ Int16 (khối 100 ms)
  ▼
api.pushAudio ──────────IPC──────▶ session.pushAudio
                                    ├──▶ WavWriter  → audio.wav        (LUÔN ghi trước)
                                    └──▶ ASRProvider (gửi mạng sau)
                                           ├─ SonioxASR → WebSocket (token realtime)
                                           └─ WhisperASR → HTTP transcribe (batch 5 s)
                                                  │ Segment
                                    ┌─────────────┘
                                    ▼
                              onSegment
                                    ├──▶ appendSegment → segments.jsonl  (persist NGAY)
                                    └──IPC──▶ renderer hiển thị
```

Điểm mấu chốt: **ghi đĩa trước, gửi mạng sau**. Mất mạng/ASR lỗi thì mất
transcript đoạn đó, nhưng audio còn nguyên và transcribe lại được. Bản v1 không
giữ audio nên mất là mất vĩnh viễn.

## Vì sao ASR (và LLM) chạy ở main process

Về lý thuyết Soniox chạy được thẳng từ renderer (key nằm trong bản tin JSON đầu,
không phải HTTP header). Vẫn đặt ở main vì:

1. API key không bao giờ vào renderer, không nằm trong localStorage.
2. Kết nối sống sót khi người dùng chuyển route trong Vue.
3. Nằm cùng chỗ với lớp lưu trữ — đây chính là chỗ v1 đứt gãy.

Hệ quả CSP: `WhisperASR`/`HttpTranscriber` và LLM tóm tắt gọi `fetch` ở **main**,
nên **không** chịu ràng buộc `connect-src` của renderer. `connect-src` vẫn liệt kê
Soniox WSS + host LLM như một lớp phòng thủ; endpoint tự chọn (Whisper/LLM local)
chạy ở main nên không cần thêm vào CSP.

## Định dạng audio: PCM thô, không phải WebM

v1 gửi blob từ `MediaRecorder`. Chunk đầu có header container, các chunk sau thì
không, nên server không decode nổi. Đó là lỗi cấu trúc, không phải lỗi tinh chỉnh.

v2 gửi `pcm_s16le` / 16000 Hz / mono. Không container, mỗi khối tự đứng độc lập,
mất khối nào chỉ mất đúng 100 ms. Whisper cũng dùng chính luồng PCM này, chỉ gói
lại thành WAV trong bộ nhớ trước khi POST.

Hạ sample rate do `new AudioContext({ sampleRate: 16000 })` lo — Chromium resample
sẵn, không cần tự viết bộ lọc.

## Speaker diarization (chỉ Soniox)

Không cần pyannote, không cần Python. Bật `enable_speaker_diarization`, mỗi token
trả về field `speaker` dạng chuỗi `"1"`, `"2"`. Ta gom token final thành segment,
cắt tại mỗi lần đổi speaker.

Whisper là batch, **không** diarization → mọi segment gán speaker `"1"`.

Tên hiển thị lưu trong `meeting.speakerNames` (`{"1": "Anh Tuấn"}`), áp lúc render.
**Không** dùng tên hiển thị làm khoá — v1 map màu theo chuỗi `"说话人 1"` nên đổi
ngôn ngữ là vỡ.

## Token final và non-final (Soniox)

Soniox trả hai loại token:

- `is_final: false` — text tạm, hiện ngay, có thể bị sửa hoặc biến mất.
- `is_final: true` — đã chốt, không bao giờ đổi nữa, chỉ gửi một lần.

UI phải tách hai vùng: transcript đã chốt (append, persist) và một dòng xám phía
dưới cho text tạm (thay thế toàn bộ mỗi lần có response, **không** ghi xuống đĩa).
Whisper không có text tạm nên chỉ có vùng đã chốt.

## Âm thanh hệ thống — sự thật theo từng nền tảng

Đây là chỗ v1 hứa suông. Thực tế:

| OS | Cách làm | Trạng thái |
|---|---|---|
| Windows | `setDisplayMediaRequestHandler` + `audio: 'loopback'` (WASAPI) | Chạy được, không cần cài thêm |
| macOS | Cần thiết bị ảo (BlackHole, Loopback) hoặc ScreenCaptureKit | **Cần người dùng cài thêm** |
| Linux | Chọn nguồn `.monitor` của PulseAudio/PipeWire qua `getUserMedia` | Chạy được nếu dùng Pulse/PipeWire |

Vì vậy `capture.ts` mặc định `'mic'`, và system audio là tuỳ chọn có thể lùi về
mic. UI phải nói rõ trạng thái, không được im lặng ghi thiếu.

Lưu ý macOS: cần khai báo `NSMicrophoneUsageDescription` trong entitlements, nếu
không app bị macOS giết ngay khi xin quyền mic.

## Lưu trữ và crash recovery

```
userData/meetings/<meetingId>/
  meeting.json     metadata, ghi nguyên tử (tmp + rename)
  segments.jsonl   append-only, mỗi dòng một segment
  audio.wav        PCM thô, header vá lại lúc dừng
```

- `meeting.json` có thêm hai trường tuỳ chọn: `tags` (mảng chuỗi đã chuẩn hoá,
  không trùng, không phân biệt hoa thường) và `pinned` (boolean). File cũ không
  có hai trường này vẫn đọc và sửa được.
- Mọi thay đổi trên một cuộc họp **đã có** phải qua `store.updateMeeting`: đọc bản
  mới nhất trên đĩa, chỉ sửa trường của mình, rồi ghi, lần lượt theo từng cuộc
  họp. Đọc rồi `writeMeeting` sẽ ghi đè mất thay đổi của thao tác khác.
- Segment persist **ngay khi được chốt**, không chờ nhịp 30 giây.
- Nhịp 30 giây chỉ cập nhật `durationMs`.
- Crash → cuộc họp kẹt ở `status: 'recording'`, `sweepUnfinished()` (recovery.ts)
  tìm ra, UI hỏi người dùng có khôi phục không. Transcript nguyên vẹn vì
  append-only; cùng lắm hỏng đúng dòng cuối và bị bỏ khi đọc.
- Cuộc họp 0 segment **và** `droppedAudioMs` = 0 thì xoá khi dừng (QĐ-02).

## Bảo mật

- API key qua `safeStorage` (Keychain / DPAPI / libsecret), không phải
  `electron-store` với khoá hardcode. Nếu OS không có kho khoá, báo cho người dùng
  chứ không âm thầm ghi plaintext.
- Ba kho khoá tách biệt: `secrets.json` (Soniox), `secrets-summary.json` (LLM tóm
  tắt), `secrets-asr.json` (ASR đám mây OpenAI-compatible). Key **không bao giờ**
  đi xuống renderer — IPC chỉ trả boolean `hasKey`.
- CSP chặt trong `csp.ts`, `connect-src` chỉ mở đúng các endpoint cần.
- `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`.
- `setWindowOpenHandler` chặn mở cửa sổ Electron cho link ngoài.

## Bản đồ file (main process)

```
electron/main/
  index.ts        cửa sổ, CSP, loopback audio, single instance, icon, makeAsr/makeLLM
  ipc.ts          ranh giới main ↔ renderer, getStartKey theo provider
  ipc-contract.ts kênh IPC dùng chung main ↔ preload (một nguồn)
  preload.ts      contextBridge, API typed
  session.ts      điều phối: audio → ASR + WAV → store; máy trạng thái cuộc họp
  store.ts        JSONL append-only, WAV, ghi nguyên tử
  secrets.ts      safeStorage (dùng cho cả 3 kho khoá)
  settings.ts     cấu hình không bí mật: LLM + ASR (provider/endpoint/model)
  summarizer.ts   map-reduce, cache, ước lượng chi phí
  llm.ts          HttpLLM — client OpenAI-compatible cho tóm tắt
  recovery.ts     quét/khôi phục/bỏ cuộc họp kẹt sau crash
  validation.ts   chuẩn hoá NFC, giới hạn độ dài
  asr/
    types.ts      interface ASRProvider (ranh giới provider)
    soniox.ts     WebSocket streaming client
    whisper.ts    WhisperASR (batch) + HttpTranscriber + pcmToWav
```

## Trạng thái "offline": đã có provider Whisper local

Provider offline mà v1 chỉ hứa nay **đã cài**: `WhisperASR` gọi một server
Whisper chuẩn OpenAI (`faster-whisper-server`, `whisper.cpp` server, hoặc
Qwen3-ASR tự host) qua `/v1/audio/transcriptions`. Nhận đúng cùng luồng PCM 16 kHz,
phát ra cùng kiểu `Segment` — **không** phải sửa `session.ts`, `ipc.ts` hay UI.

Với **Whisper local**, audio không rời máy. Kết hợp thêm **LLM local** (Ollama /
LM Studio, trỏ endpoint tóm tắt về `localhost`) thì toàn bộ pipeline chạy offline —
và **chỉ khi đó** README mới được phép nói "offline, dữ liệu không rời máy".

> Lưu ý: DashScope (Qwen ASR đám mây) gọi là "OpenAI-compatible" nhưng dùng
> `/compatible-mode/v1/chat/completions` (audio nhúng message chat), **không phải**
> `/v1/audio/transcriptions`. Muốn dùng Qwen3-ASR qua provider Whisper thì tự host
> một server Qwen3-ASR chuẩn OpenAI; xem `docs/HUONG-DAN-CAI-DAT.md` mục 4.
