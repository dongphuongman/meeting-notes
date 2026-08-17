# Hướng dẫn cài đặt & chạy — AI Meeting Notes

Ứng dụng Electron ghi âm cuộc họp → chuyển văn bản (**Soniox** đám mây hoặc
**Whisper / OpenAI-compatible** local) → tóm tắt bằng **LLM** (Qwen/Kimi hoặc bất
kỳ endpoint OpenAI-compatible nào). Chạy trên Windows, macOS, Linux.

> **Dữ liệu đi đâu:** với cấu hình mặc định, audio được gửi lên Soniox để nhận
> dạng; transcript được gửi lên Qwen/Kimi để tóm tắt — bằng **API key của bạn**.
> Mọi thứ khác (file audio, transcript, tên người nói, metadata, bản xuất) **nằm
> trên máy bạn**. App không có backend. Ở cấu hình mặc định, đây **không** phải
> app "offline". Muốn nhận dạng chạy hoàn toàn trên máy, đổi ASR sang **Whisper
> local** (xem [mục 4](#4-cấu-hình-api-key)); khi đó audio **không** rời máy bạn.

---

## 1. Yêu cầu hệ thống

| Thứ | Yêu cầu |
|---|---|
| Node.js | **22 trở lên** (Electron 43 dùng Node 22). Kiểm tra: `node -v` |
| npm | Đi kèm Node |
| Git | Để tải mã |
| Chuyển văn bản (ASR) | **Một trong hai**: Soniox API key (https://console.soniox.com) **hoặc** một server Whisper local chuẩn OpenAI `/v1/audio/transcriptions` |
| Qwen / Kimi API key (hoặc LLM local) | **Tuỳ chọn** — chỉ để tóm tắt |

Không cần ffmpeg, không cần Python.

**Theo nền tảng:**
- **Windows:** thu âm hệ thống chạy sẵn (WASAPI loopback).
- **macOS:** cần khai báo quyền mic (đã cấu hình sẵn). Thu âm **hệ thống** cần
  cài thiết bị ảo như **BlackHole** (ngoài phạm vi app — app sẽ báo nếu không có).
- **Linux:** cần PulseAudio/PipeWire; thu âm hệ thống dùng nguồn `.monitor`.

---

## 2. Tải mã & cài phụ thuộc

```bash
git clone <repo-url>
cd meeting-notes
npm install
```

`npm install` cũng tải sẵn binary Electron (~vài trăm MB, chạy một lần).

---

## 3. Chạy ở chế độ phát triển (dev)

```bash
npm run dev
```

Lệnh này (`scripts/dev.mjs`) tự động:
1. Build main process + preload (esbuild): `dist/electron/main/`.
2. Khởi động Vite dev server ở `http://localhost:5173` (renderer có **HMR** —
   sửa UI thấy đổi ngay).
3. Mở cửa sổ Electron trỏ vào dev server.

Thoát: đóng cửa sổ hoặc `Ctrl-C` (tự dọn mọi tiến trình con).

> Sửa mã **main process** (`electron/main/**`) thì `Ctrl-C` rồi `npm run dev`
> lại (HMR chỉ áp cho renderer).

---

## 4. Cấu hình API key

Không nhập key qua file — nhập **trong app** để key được cất vào kho khoá OS:

1. Mở app (`npm run dev` hoặc bản đã cài).
2. Vào **Cài đặt**.
3. Chọn **bộ chuyển văn bản (ASR)** rồi nhập key nếu cần (Soniox bắt buộc key;
   Whisper local không cần) — xem mục dưới.
4. (Tuỳ chọn) dán **API key LLM tóm tắt** → **Lưu key**.

Key được lưu qua kho khoá của hệ điều hành (**Keychain** trên macOS, **DPAPI**
trên Windows, **libsecret** trên Linux) — mã hoá, **không** phải văn bản thường.
Nếu máy không có kho khoá an toàn, app **báo rõ** thay vì âm thầm ghi plaintext.

> Key **không bao giờ** đi xuống renderer; app chỉ hỏi "đã có key hay chưa".

### Chọn bộ chuyển văn bản (ASR)

Vào **Cài đặt → Bộ chuyển văn bản (ASR)**, chọn một trong hai:

| Provider | Audio đi đâu | Key |
|---|---|---|
| **Soniox** (mặc định) | Lên Soniox (đám mây), realtime | Bắt buộc Soniox key |
| **Whisper / OpenAI-compatible** | Lên endpoint bạn cấu hình | Tuỳ chọn |

Provider Whisper gọi endpoint chuẩn OpenAI **`/v1/audio/transcriptions`** (multipart
`file`+`model`, nhận `{ text }`). Có thể trỏ tới:

- **Server local (đường offline)** — vd
  [`faster-whisper-server`](https://github.com/fedirz/faster-whisper-server) chạy ở
  `http://localhost:8000`. Để trống Endpoint là dùng mặc định này. **Không cần key**;
  audio **ở lại máy bạn**, không lên đám mây.
- **Qwen3-ASR tự host** — chạy một server Qwen3-ASR chuẩn OpenAI (vd
  [Quantatirsk/qwen3-asr](https://github.com/Quantatirsk/qwen3-asr),
  [malaiwah/qwen3-asr-server](https://github.com/malaiwah/qwen3-asr-server)), rồi điền
  Endpoint/Model của server đó. Nhập API key nếu server yêu cầu.

> **Lưu ý về DashScope (Qwen ASR đám mây):** endpoint "OpenAI-compatible" của DashScope
> là **`/compatible-mode/v1/chat/completions`** (audio nhúng trong message chat), **không
> phải** `/v1/audio/transcriptions`. Vì vậy **không** trỏ thẳng provider Whisper vào
> DashScope được — hãy tự host một server Qwen3-ASR chuẩn OpenAI như trên.

Đổi provider có hiệu lực ở **phiên ghi kế tiếp**. Nếu endpoint Whisper lỗi/không nghe,
app hiện banner "Mất kết nối… Bản ghi âm vẫn được lưu" (audio vẫn ghi WAV — QĐ-01).

**Chọn nhà cung cấp LLM (tuỳ chọn, qua biến môi trường):** mặc định là Kimi
(Moonshot). Đổi sang Qwen hoặc endpoint khác:

| Biến | Mặc định (Kimi) | Ví dụ Qwen (DashScope) |
|---|---|---|
| `SUMMARY_ENDPOINT` | `https://api.moonshot.cn/v1/chat/completions` | `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions` |
| `SUMMARY_MODEL` | `moonshot-v1-8k` | `qwen-plus` |

Ví dụ: `SUMMARY_ENDPOINT=... SUMMARY_MODEL=qwen-plus npm run dev`

---

## 5. Dùng cơ bản

1. **Ghi âm** → chọn **Nguồn** (Mic / Hệ thống / Cả hai) → **Bắt đầu**.
   - Text tạm hiện màu xám, rồi chốt thành transcript có nhãn người nói.
   - Mất mạng vẫn tiếp tục ghi audio; app báo banner, không mất tiếng.
2. **Dừng** → cuộc họp xuất hiện ở **Lịch sử**.
3. **Nhắc lại** (trang chi tiết): đổi tên cuộc họp, đổi tên người nói,
   **Tạo tóm tắt** (hỏi xác nhận nếu tốn > 3 lượt gọi API), **Sao chép Markdown**.
   - Bản tóm tắt được sinh **theo ngôn ngữ giao diện đang chọn** (Việt/Anh) —
     đổi ngôn ngữ ở thanh bên rồi Tạo tóm tắt sẽ ra đúng ngôn ngữ đó.
   - Transcript giữ nguyên ngôn ngữ gốc của cuộc họp (ASR tự nhận diện). Whisper
     là batch nên không có text tạm và không tách người nói (mọi segment "Người nói 1").
4. Nếu app thoát đột ngột lúc đang ghi, lần mở sau sẽ **hỏi khôi phục**.

---

## 6. Đóng gói phát hành

```bash
npm run build
```

Chạy tuần tự: typecheck → build main + renderer → `electron-builder`. Kết quả
trong `release/`:
- Windows: `.exe` (NSIS)
- macOS: `.dmg`
- Linux: `.AppImage`

> **macOS:** bản build không ký sẽ bị Gatekeeper chặn trên máy khác. Phát hành
> thật cần chứng chỉ **Developer ID Application** + notarize. Icon app
> (`build-resources/icon.png`, microphone trên nền xanh) sinh bằng
> `npm run icon:build`; electron-builder tự chuyển sang `.icns`/`.ico`/`.png`.

Chỉ build cho nền tảng hiện tại, không đóng gói (nhanh, để thử):
```bash
npx electron-builder --dir      # ra thư mục app chưa nén trong release/
```

---

## 7. Kiểm thử & chất lượng

```bash
npm run typecheck        # tsc + vue-tsc (BẮT BUỘC trước commit)
npm run lint             # eslint
npm test                 # 263 test unit + tích hợp
npm run test:unit
npm run test:integration
npm run test:e2e         # build app rồi chạy Playwright trên Electron thật
npm run test:regression  # bộ regression: luồng mất dữ liệu + bug v1
```

---

## 8. Dữ liệu lưu ở đâu

Dưới thư mục userData của Electron (tên thư mục theo tên app — bản đóng gói là
`AI Meeting Notes`, bản dev là `ai-meeting-notes`):

| OS | Đường dẫn |
|---|---|
| macOS | `~/Library/Application Support/<tên app>/` |
| Windows | `%APPDATA%\<tên app>\` |
| Linux | `~/.config/<tên app>/` |

Bên trong: `secrets.json` (Soniox), `secrets-summary.json` (LLM tóm tắt),
`secrets-asr.json` (ASR đám mây OpenAI-compatible) — đều đã mã hoá — `settings.json`
(cấu hình LLM/ASR không bí mật) và `meetings/<id>/` gồm `meeting.json`,
`segments.jsonl`, `audio.wav`.

---

## 9. Xử lý sự cố

| Hiện tượng | Nguyên nhân & cách xử lý |
|---|---|
| Bấm Bắt đầu báo "Chưa cấu hình API key" | Đang dùng Soniox mà chưa lưu key. Vào **Cài đặt** nhập key, hoặc đổi ASR sang Whisper local (không cần key). |
| Báo "Chưa được cấp quyền micro" | OS chặn mic. Mở cài đặt hệ thống bật quyền cho app, chạy lại. |
| "Hệ thống không có kho khoá an toàn" | Máy thiếu Keychain/DPAPI/libsecret. Cài/ bật kho khoá OS, hoặc chấp nhận rủi ro. |
| "Không lấy được audio hệ thống — chỉ ghi mic" | macOS chưa cài BlackHole, hoặc bị từ chối chia sẻ. App tự lùi về mic. |
| Banner "Mất kết nối… Bản ghi âm vẫn được lưu" | Rớt mạng/Soniox lỗi. App tự nối lại tối đa 5 lần; audio vẫn ghi. |
| `npm run dev` báo cổng 5173 bận | Có tiến trình Vite khác. Tắt nó, hoặc đặt cổng khác trong `vite.config.ts`. |
| `npm run typecheck` đỏ | Sửa lỗi type trước khi commit — `vite build` KHÔNG kiểm type. |
| macOS mở app báo "không xác minh được nhà phát triển" | Bản chưa ký. Chuột phải → Mở, hoặc ký + notarize. |

---

## 10. Cấu trúc lệnh nhanh (tra cứu)

```
npm install            # cài phụ thuộc (+ tải Electron)
npm run dev            # chạy dev (Vite + Electron, HMR)
npm run build          # đóng gói 3 nền tảng → release/
npm test               # unit + tích hợp
npm run test:e2e       # E2E trên Electron thật
npm run typecheck      # kiểm type (bắt buộc)
npm run lint           # kiểm lint
npm run icon:build     # sinh lại icon placeholder
```

Tài liệu liên quan: `docs/RELEASE.md` (checklist phát hành 3 OS),
`docs/KE-HOACH-TRIEN-KHAI.md` (đặc tả), `docs/ARCHITECTURE.md` (kiến trúc).
