# Prompt cho Claude Code

Cách dùng: mỗi phase là một phiên làm việc riêng. Dán prompt tương ứng, để nó
chạy xong, review, rồi mới sang phase sau. Đừng dán cả bảy phase một lượt —
context sẽ loãng và nó bắt đầu đoán.

`CLAUDE.md` ở gốc repo được đọc tự động mỗi phiên, nên không cần nhắc lại
ràng buộc trong prompt.

---

## Chuẩn bị

```bash
git init
git add . && git commit -m "chore: tài liệu, thiết kế, khung code"
claude
```

---

## Phase 0 — Hạ tầng kiểm thử

```
Đọc CLAUDE.md và docs/KE-HOACH-TRIEN-KHAI.md mục 3.1 và Phase 0.

Dựng hạ tầng, chưa viết logic nghiệp vụ nào:

1. Cấu hình: Vitest, Playwright cho Electron, ESLint, script typecheck.
   Nâng Electron lên bản hiện hành. Thêm ws và @types/ws. Bỏ electron-store.
   Xoá electron-builder.json, giữ cấu hình build trong package.json.

2. Fake Soniox server ở test/fake-soniox/. Nói đúng protocol thật, có công
   tắc dựng đủ 6 kịch bản ở mục 3.1: phát token theo kịch bản, đóng đột ngột,
   trả từng loại error_type, im lặng sau config, trả finished rồi đóng, đếm
   byte audio nhận được.

3. Dữ liệu test: WAV 16 kHz mẫu, kịch bản token JSON, transcript tiếng Việt
   có dấu (cả dạng NFC và NFD).

4. CI: typecheck → lint → unit → tích hợp.

Fake server phải tự test được chính nó. Xong thì chạy toàn bộ và báo kết quả.
```

**Xong khi:** CI xanh, fake server có test riêng.

---

## Phase 1 — Lưu trữ và bí mật

```
Đọc Phase 1 trong docs/KE-HOACH-TRIEN-KHAI.md.

Viết test TRƯỚC, để đỏ, rồi mới sửa code cho xanh:
- TC-ST-001…010 (JSONL, WAV header, ghi nguyên tử, crash recovery)
- TC-SEC-002…004, 007 (safeStorage, không có kho khoá, chmod 600)
- TC-LEN-001…016 (giới hạn độ dài, NFC/NFD)

electron/main/store.ts, secrets.ts, validation.ts đã có sẵn khung. Sửa cho
đúng, đừng viết lại từ đầu trừ khi thiết kế sai.

Chú ý TC-LEN-006: chuỗi tiếng Việt dạng NFD phải cho kết quả y hệt NFC.
Chú ý TC-ST-005: kill process giữa lúc ghi meeting.json, chạy 20 lần, không
lần nào được hỏng dữ liệu.
```

**Xong khi:** toàn bộ TC-ST, TC-SEC, TC-LEN xanh.

---

## Phase 2 — Provider Soniox

```
Đọc Phase 2 và mục 2.3 (bất biến BB-1…BB-5).

Viết test trước với fake server:
- TC-SEG-001…010 (gom token thành segment)
- TC-RC-001…008 (reconnect, backoff, biên 5/6 lần)
- TC-STOP-001…010 (QĐ-04, dừng ở từng trạng thái)

electron/main/asr/soniox.ts đã có khung. Kiểm chứng nó chống lại fake server
và sửa chỗ sai.

TC-RC-005 quan trọng nhất: nối lại thành công phải đặt lại bộ đếm về 0. Đây
là bug reconnect vô hạn của v1.

Cuối phase, sau khi mọi test xanh, chạy MỘT phiên với API Soniox thật 10 phút
để xác nhận protocol khớp. Báo cho tôi trước khi chạy phần này.
```

**Xong khi:** TC-SEG, TC-RC, TC-STOP xanh; một phiên thật cho transcript có
nhãn người nói đúng.

---

## Phase 3 — Điều phối phiên

```
Đọc Phase 3, mục 2.2 (chuyển trạng thái), 2.4 (bảng quyết định bắt đầu ghi).

Viết test trước:
- Audio vào WAV kể cả khi ASR chết (BB-1)
- TC-Q1-001…010 (QĐ-01, ghi âm sống sót khi ASR chết)
- TC-Q2-001…011 (QĐ-02, xoá cuộc họp rỗng)
- Bảng quyết định 2.4 đủ 5 nhánh
- Bảng chuyển trạng thái 2.2, gồm cả các ô "không hợp lệ"

Code: session.ts, ipc.ts, preload.ts.

Tiêu chí ra duy nhất đáng kể: đẩy PCM vào IPC rồi đọc segments.jsonl ra phải
đúng nội dung. Đây là mắt xích v1 bị đứt khiến trang Lịch sử luôn rỗng.
```

**Xong khi:** vòng PCM → IPC → store → đọc lại chạy thông.

---

## Phase 4 — Thu âm ở renderer

```
Đọc Phase 4 và src/audio/capture.ts.

Viết test trước:
- Worklet đổi Float32 → Int16 đúng ở biên -1.0, 0, +1.0, và giá trị tràn
- Mỗi khối đúng 1600 sample
- stop() giải phóng hết track
- Track PHẢI còn sống suốt phiên — v1 gọi stop() ngay sau khi start recorder
  nên không thu được gì. Test này bắt buộc.

Sau đó chạy tay theo checklist trong mục 3.3 trên máy hiện tại, ghi lại kết
quả. Hai nền tảng còn lại tôi tự chạy.
```

---

## Phase 5 — Giao diện

```
Mở design/mockup.html xem trước. Đó là thiết kế đã duyệt.

Dựng 4 trang theo mockup: Ghi âm, Biên bản, Lịch sử, Cài đặt. Kèm i18n VI/EN.

Dùng đúng token màu, font và khoảng cách trong mockup. Font: Be Vietnam Pro
cho nội dung, IBM Plex Mono cho timecode và số.

Trạng thái bắt buộc phải dựng, không được bỏ:
- Đang ghi bình thường, có dòng văn bản tạm in nghiêng xám
- Mất transcript: banner + khoảng gạch chéo trên dải thời gian (QĐ-01)
- Tóm tắt cũ sau khi đổi tên (QĐ-05)
- Hộp thoại xác nhận chi phí (QĐ-03)
- Khôi phục sau crash

Chưa tự động hoá E2E ở phase này, bố cục còn có thể đổi. Chạy tay trước.
Xong bố cục thì viết TC-E2E-001…010.
```

---

## Phase 6 — Tóm tắt và xuất

```
Đọc QĐ-03 và Phase 6.

Viết test trước, dùng LLM giả, KHÔNG gọi API thật:
- TC-SUM-001…020

Chú ý TC-SUM-011: lỗi ở khối 4/6, thử lại chỉ được gọi 3 lượt còn thiếu.
Chú ý TC-REN-004: sau khi đổi tên người nói, mọi khối gửi lên LLM phải mang
tên mới. Cache cũ nhúng tên cũ, không xoá là sai âm thầm.

Code: summarizer.ts đã có khung, và phần xuất Markdown.

Cuối phase chạy một cuộc họp thật 2 tiếng để đối chiếu ước lượng token với
số thật API báo về. Báo tôi trước.
```

---

## Phase 7 — Cứng hoá

```
Đọc Phase 7 và mục 3.4.

1. Chạy 3 kịch bản thăm dò ở mục 3.4, ghi lại phát hiện.
2. Đo NFR-01 (độ trễ ≤ 1,5 s) và NFR-03 (ghi liên tục 3 giờ, bộ nhớ ≤ 500 MB).
3. Đóng gói 3 nền tảng, cài trên máy sạch.
4. Rà README theo bảng "Where your data goes" — không được có câu nào sai.
5. Viết báo cáo kết quả kiểm thử theo mẫu ở mục 4.1: kết luận nên phát hành
   hay không, phạm vi chưa test, bug còn mở, rủi ro còn lại.
```

---

## Prompt phụ — dùng khi cần

**Rà soát trước khi merge:**
```
Rà nhánh này theo 6 luật không được vi phạm trong CLAUDE.md và bảng cạm bẫy
v1. Với mỗi vi phạm: chỉ file và dòng, giải thích hậu quả, đề xuất cách sửa.
Đừng sửa, chỉ báo cáo.
```

**Khi gặp chỗ đặc tả chưa rõ:**
```
Dừng lại, đừng đoán. Ghi câu hỏi vào mục 1.3 của docs/KE-HOACH-TRIEN-KHAI.md
theo đúng định dạng Q cũ, nêu rõ nó chặn phần nào, rồi hỏi tôi.
```

**Khi test đỏ mà không rõ lỗi ở đâu:**
```
Đừng sửa test cho nó xanh. Xác định trước: test sai hay code sai? Nếu test
đúng mà code sai thì sửa code. Nếu test sai thì giải thích tại sao trước khi
sửa test.
```
