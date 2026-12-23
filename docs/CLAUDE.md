# AI Meeting Notes v2 — ngữ cảnh dự án

Ứng dụng Electron ghi âm cuộc họp, chuyển thành văn bản realtime qua Soniox,
sinh tóm tắt bằng LLM. Chạy trên Windows, macOS, Linux.

Đây là bản **viết lại** từ một bản v1 hỏng. Phần lớn ràng buộc dưới đây tồn
tại vì v1 đã sai đúng chỗ đó.

## Tài liệu — đọc trước khi code

| File | Nội dung |
|---|---|
| `docs/KE-HOACH-TRIEN-KHAI.md` | **Nguồn chân lý.** Đặc tả (49 FR), 6 quyết định QĐ-01…06, 133 test case, lộ trình 7 phase |
| `docs/ARCHITECTURE.md` | Luồng dữ liệu, ranh giới local/cloud, lý do từng lựa chọn kỹ thuật |
| `design/mockup.html` | Thiết kế 8 màn hình. Mở bằng trình duyệt |

Mọi test case phải truy vết về một mã FR. Yêu cầu không có test, hoặc test
không có yêu cầu, đều là lỗ hổng phải báo.

## Luật không được vi phạm

Vi phạm những điều này là lỗi nghiêm trọng, kể cả khi test xanh.

1. **Không bao giờ mất audio.** Mọi khối PCM ghi vào WAV **trước**, gửi mạng
   sau. ASR chết không dừng ghi âm (QĐ-01).
2. **API key không được vào renderer.** Không localStorage, không truyền qua
   IPC xuống renderer, không log ra. Chỉ `safeStorage` ở main process.
3. **Không mock trá hình.** Thiếu key thì báo thiếu key. Không bao giờ trả về
   nội dung giả trông như thật — v1 làm vậy và người dùng tưởng đó là tóm tắt
   cuộc họp của mình.
4. **Không hứa sai trong README.** Audio đi lên Soniox, transcript đi lên LLM.
   Cấm viết "no cloud upload".
5. **Segment persist ngay khi chốt**, không gom lại ghi sau, không chờ nhịp
   30 giây.
6. **Viết test trước khi viết code.** Test phải đỏ trước, rồi mới làm nó xanh.

## Bất biến của lớp ASR

- `reconnectAttempts` chỉ đặt lại khi kết nối **thành công**, tuyệt đối không
  đặt lại trong `connect()`. Đặt sai chỗ → reconnect vô hạn (bug v1).
- Token `is_final: true` chỉ phát ra đúng một lần.
- Sau `stop()`, không callback nào được gọi nữa.
- `baseMs` cộng dồn qua mỗi lần xoay kết nối, timestamp không nhảy về 0.
- `pushAudio` khi ASR chết vẫn ghi WAV, chỉ bỏ phần gửi mạng.

## Protocol Soniox — dễ làm sai

- Endpoint `wss://stt-rt.soniox.com/transcribe-websocket`, model `stt-rt-v5`.
- `api_key` nằm trong **bản tin JSON đầu tiên**, không phải HTTP header.
- Audio là **PCM s16le / 16000 Hz / mono**, binary frame.
  Không gửi blob WebM từ `MediaRecorder` — chunk thứ 2 trở đi không có header
  container, server không decode được. Đây là lỗi chí mạng của v1.
- Kết thúc stream: gửi **frame rỗng**, chờ `{finished: true}` rồi server đóng.
- Diarization: bật `enable_speaker_diarization`, mỗi token có field `speaker`
  dạng chuỗi `"1"`, `"2"`. Không cần pyannote, không cần Python.
- Phân nhánh lỗi theo `error_type` (ổn định), **không** theo `error_message`.

## Sáu quyết định đã chốt

| Mã | Nội dung |
|---|---|
| QĐ-01 | ASR chết không dừng ghi âm. Đếm `droppedAudioMs`, báo cho người dùng |
| QĐ-02 | Cuộc họp 0 segment **và** `droppedAudioMs` = 0 thì xoá. Có dropped thì giữ |
| QĐ-03 | Transcript dài → map-reduce nhiều lượt. Cache theo khối. Hỏi trước nếu > 3 lượt |
| QĐ-04 | Dừng khi `listening` chờ tối đa 5 s; các trạng thái khác thoát ngay |
| QĐ-05 | Đổi tên người nói không tự sinh lại tóm tắt. Đánh dấu stale **và xoá cache** |
| QĐ-06 | Tên cuộc họp 200 ký tự, tên người nói 50. Chuẩn hoá NFC trước khi đếm |

Nhãn (SRS-01): tối đa 30 ký tự mỗi nhãn, 10 nhãn mỗi cuộc họp.

Chi tiết và lý do đầy đủ ở mục 1.4 của `docs/KE-HOACH-TRIEN-KHAI.md`.

## Bản đồ file

```
electron/main/
  index.ts        cửa sổ, CSP, loopback audio, single instance
  ipc.ts          ranh giới main ↔ renderer
  preload.ts      contextBridge, API typed
  session.ts      điều phối: audio → ASR + WAV → store
  store.ts        JSONL append-only, WAV, ghi nguyên tử
  secrets.ts      safeStorage
  summarizer.ts   map-reduce, cache, ước lượng chi phí
  validation.ts   chuẩn hoá NFC, giới hạn độ dài
  meeting-meta.ts nhãn và ghim: kiểm tra đầu vào, trả mã lỗi
  asr/
    types.ts      interface ASRProvider
    soniox.ts     WebSocket client
src/
  audio/capture.ts  AudioWorklet, quyền mic, trộn nguồn
  components/MeetingTags.vue  thêm/gỡ nhãn ở trang Nhắc lại
  lib/history.ts    lọc theo nhãn, sắp xếp, thứ tự ghim
  pages/            3 trang UI (chưa viết)
public/
  pcm-worklet.js  Float32 → Int16
test/
  fake-soniox/    server giả — làm trước mọi thứ khác
```

## Lệnh

```bash
npm run dev          # Electron + Vite
npm run typecheck    # tsc --noEmit — PHẢI chạy, vite build không check type
npm run lint
npm test             # Vitest: unit + tích hợp
npm run test:e2e     # Playwright
npm run build        # đóng gói 3 nền tảng
```

`npm run typecheck` là bắt buộc trước mỗi commit. v1 có lỗi type thật trong
`store.ts` nằm im suốt 23 commit vì `vite build` không kiểm tra type.

## Quy ước

- Comment giải thích **tại sao**, không giải thích cái gì. Đặc biệt ở chỗ có
  ràng buộc không hiển nhiên.
- Thông báo lỗi cho người dùng: nói chuyện gì xảy ra và làm gì tiếp theo.
  Không xin lỗi, không mơ hồ. Viết bằng tiếng Việt tự nhiên.
- Không dùng `localStorage`/`sessionStorage` ở bất kỳ đâu.
- Không thêm thư viện mới nếu chưa hỏi.

## Cạm bẫy đã gặp ở v1 — đừng lặp lại

| Bug | Biểu hiện |
|---|---|
| `stream.getTracks().forEach(t => t.stop())` ngay sau khi start recorder | Không thu được âm thanh nào |
| Renderer gọi thẳng ASR, không qua main | Persistence đứt, Lịch sử luôn rỗng |
| `reconnectAttempts` reset trong `start()` | Reconnect vô hạn |
| `electron-store` với `encryptionKey` hardcode | Không phải mã hoá, chỉ là obfuscation |
| Đọc + ghi lại toàn bộ JSON mỗi segment | O(n²), hỏng file khi crash |
| Map màu người nói theo tên hiển thị | Vỡ khi đổi ngôn ngữ |
| Không có CSP | Renderer gọi ra ngoài thoải mái |
| Hai file cấu hình electron-builder | Một file bị che, không ai biết |
