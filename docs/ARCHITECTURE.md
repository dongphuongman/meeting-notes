# Kiến trúc v2 — Local + Soniox

## Ranh giới: cái gì local, cái gì lên mạng

Đây là điều bản v1 nói sai và v2 phải nói đúng.

| Thành phần | Ở đâu |
|---|---|
| Thu âm (mic / system audio) | Máy người dùng |
| File ghi âm `audio.wav` | Máy người dùng, không bao giờ upload |
| Transcript, metadata, tên người nói | Máy người dùng (`userData/meetings/`) |
| Export Markdown | Máy người dùng |
| **Nhận dạng giọng nói (ASR)** | **Soniox — audio được stream lên mạng** |
| **Tóm tắt AI** | **Qwen / Kimi — transcript được gửi lên mạng** |

README **phải** nói rõ hai dòng in đậm. Không được viết "no cloud upload".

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
api.recording.pushAudio ──IPC──▶ session.pushAudio
                                    ├──▶ WavWriter  → audio.wav      (luôn ghi)
                                    └──▶ SonioxASR  → WebSocket      (nếu có mạng)
                                                          │ tokens
                                    ┌─────────────────────┘
                                    ▼
                              gom theo speaker
                                    ├──▶ appendSegment → segments.jsonl
                                    └──IPC──▶ renderer hiển thị
```

Điểm mấu chốt: **ghi đĩa trước, gửi mạng sau**. Mất mạng thì mất transcript
đoạn đó, nhưng audio còn nguyên và transcribe lại được. Bản v1 không giữ audio
nên mất là mất vĩnh viễn.

## Vì sao ASR chạy ở main process

Soniox nhận `api_key` trong bản tin JSON đầu tiên nên về lý thuyết chạy được
thẳng từ renderer. Vẫn đặt ở main vì:

1. API key không bao giờ vào renderer, không nằm trong localStorage.
2. Kết nối sống sót khi người dùng chuyển route trong React.
3. Nằm cùng chỗ với lớp lưu trữ — đây chính là chỗ v1 đứt gãy.

## Định dạng audio: PCM thô, không phải WebM

v1 gửi blob từ `MediaRecorder`. Chunk đầu có header container, các chunk sau
thì không, nên server không decode nổi. Đó là lỗi cấu trúc, không phải lỗi
tinh chỉnh.

v2 gửi `pcm_s16le` / 16000 Hz / mono. Không container, mỗi khối tự đứng độc
lập, mất khối nào chỉ mất đúng 100 ms.

Hạ sample rate do `new AudioContext({ sampleRate: 16000 })` lo — Chromium
resample sẵn, không cần tự viết bộ lọc.

## Speaker diarization

Không cần pyannote, không cần Python. Bật `enable_speaker_diarization`, mỗi
token trả về field `speaker` dạng chuỗi `"1"`, `"2"`. Ta gom token final thành
segment, cắt tại mỗi lần đổi speaker.

Tên hiển thị lưu trong `meeting.speakerNames` (`{"1": "Anh Tuấn"}`), áp lúc
render. **Không** dùng tên hiển thị làm khoá — v1 map màu theo chuỗi
`"说话人 1"` nên đổi ngôn ngữ là vỡ.

## Token final và non-final

Soniox trả hai loại token:

- `is_final: false` — text tạm, hiện ngay, có thể bị sửa hoặc biến mất.
- `is_final: true` — đã chốt, không bao giờ đổi nữa, chỉ gửi một lần.

UI phải tách hai vùng: transcript đã chốt (append, persist) và một dòng xám
phía dưới cho text tạm (thay thế toàn bộ mỗi lần có response, **không** ghi
xuống đĩa).

## Âm thanh hệ thống — sự thật theo từng nền tảng

Đây là chỗ v1 hứa suông. Thực tế:

| OS | Cách làm | Trạng thái |
|---|---|---|
| Windows | `setDisplayMediaRequestHandler` + `audio: 'loopback'` (WASAPI) | Chạy được, không cần cài thêm |
| macOS | Cần thiết bị ảo (BlackHole, Loopback) hoặc ScreenCaptureKit | **Cần người dùng cài thêm** |
| Linux | Chọn nguồn `.monitor` của PulseAudio/PipeWire qua `getUserMedia` | Chạy được nếu dùng Pulse/PipeWire |

Vì vậy `capture.ts` mặc định `'mic'`, và system audio là tuỳ chọn có thể lùi
về mic. UI phải nói rõ trạng thái, không được im lặng ghi thiếu.

Lưu ý macOS: cần khai báo `NSMicrophoneUsageDescription` trong entitlements,
nếu không app bị macOS giết ngay khi xin quyền mic.

## Lưu trữ và crash recovery

```
userData/meetings/<meetingId>/
  meeting.json     metadata, ghi nguyên tử (tmp + rename)
  segments.jsonl   append-only, mỗi dòng một segment
  audio.wav        PCM thô, header vá lại lúc dừng
```

- Segment persist **ngay khi được chốt**, không chờ nhịp 30 giây.
- Nhịp 30 giây chỉ cập nhật `durationMs`.
- Crash → cuộc họp kẹt ở `status: 'recording'`, `findUnfinished()` tìm ra,
  UI hỏi người dùng có khôi phục không. Transcript nguyên vẹn vì append-only;
  cùng lắm hỏng đúng dòng cuối và bị bỏ khi đọc.

## Bảo mật

- API key qua `safeStorage` (Keychain / DPAPI / libsecret), không phải
  `electron-store` với khoá hardcode. Nếu OS không có kho khoá,
  báo cho người dùng chứ không âm thầm ghi plaintext.
- CSP chặt trong `index.ts`, `connect-src` chỉ mở đúng các endpoint cần.
- `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`.
- `setWindowOpenHandler` chặn mở cửa sổ Electron cho link ngoài.

## Việc cần làm khi migrate

1. `npm i ws` và `npm i -D @types/ws`. Bỏ `electron-store`.
2. Nâng Electron 28 → bản hiện hành. `sandbox: true` và loopback audio cần
   bản mới; Electron 28 cũng đã hết hỗ trợ bảo mật.
3. Xoá `electron/main/transcriber.ts` và `speaker.ts` — hai file mock này
   không còn đường gọi tới.
4. Xoá `electron-builder.json` (đang bị `build` trong `package.json` che),
   giữ đúng một nguồn cấu hình.
5. Thêm script: `"typecheck": "tsc --noEmit"`. Riêng bước này bắt được lỗi
   type ở `store.ts` cũ mà `vite build` bỏ sót.
6. Sửa README theo bảng ở đầu tài liệu này.
7. Thêm `resources/` vào repo hoặc bỏ `extraResources` — hiện trỏ vào thư mục
   không tồn tại, `electron-builder` sẽ fail lúc đóng gói.

## Cắm provider offline sau này

`ASRProvider` trong `asr/types.ts` là interface duy nhất cần thoả. Một
`WhisperASR` chạy `whisper.cpp` qua child process nhận đúng cùng luồng PCM
16 kHz, phát ra cùng kiểu `Segment`. Không phải sửa `session.ts`, `ipc.ts`
hay UI. Khi đó README mới được phép nói "offline, dữ liệu không rời máy" —
và chỉ cho riêng chế độ đó.
