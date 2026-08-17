# Kế hoạch triển khai AI Meeting Notes v2

Tài liệu này là cơ sở kiểm thử. Mọi test case phải truy vết về một mã FR/NFR
trong đây. Yêu cầu nào không có test case, và test case nào không có yêu cầu,
đều là lỗ hổng cần báo.

- **Phiên bản:** 2.0
- **Kiến trúc:** Local-first, ASR cắm được — Soniox (đám mây) hoặc Whisper /
  OpenAI-compatible (local). Xem `docs/ARCHITECTURE.md`.
- **Nền tảng:** Windows, macOS, Linux

> **Ghi chú cập nhật:** phần đặc tả dưới đây là bản chốt v2 ban đầu. Các bổ sung
> sau khi chốt (provider ASR local Whisper, cứng hoá bảo mật, icon) được gom ở
> **mục 1.5** để giữ dấu vết "đã chốt gì / thêm gì sau".

---

# PHẦN 1 — ĐẶC TẢ

## 1.1 Trong phạm vi

| Mã | Yêu cầu | Ưu tiên |
|---|---|---|
| FR-01 | Thu âm từ micro trên cả ba nền tảng | Cao |
| FR-02 | Thu âm hệ thống trên Windows; macOS/Linux theo điều kiện nền tảng | TB |
| FR-03 | Chuyển audio về PCM s16le / 16 kHz / mono trước khi gửi đi | Cao |
| FR-04 | Ghi toàn bộ audio ra `audio.wav` cục bộ, độc lập với trạng thái mạng | Cao |
| FR-05 | Stream audio tới Soniox, nhận token realtime | Cao |
| FR-06 | Hiển thị text tạm (non-final) tách biệt với text đã chốt (final) | Cao |
| FR-07 | Gom token final thành segment, cắt tại mỗi lần đổi người nói | Cao |
| FR-08 | Ghi mỗi segment xuống đĩa ngay khi được chốt | Cao |
| FR-09 | Tự kết nối lại khi rớt mạng, tối đa 5 lần, backoff luỹ thừa | Cao |
| FR-10 | Xoay kết nối trước khi chạm trần 300 phút của Soniox | TB |
| FR-11 | Dừng ghi: gửi frame rỗng, chờ token cuối, vá header WAV | Cao |
| FR-12 | Đặt lại tên người nói, lưu theo `speakerId` không theo tên hiển thị | TB |
| FR-13 | Sinh tóm tắt AI từ transcript qua Qwen hoặc Kimi | Cao |
| FR-14 | Xuất toàn bộ cuộc họp ra Markdown, copy vào clipboard | TB |
| FR-15 | Danh sách lịch sử cuộc họp, mở lại xem chi tiết | Cao |
| FR-16 | Phát hiện cuộc họp dở dang sau crash, hỏi người dùng khôi phục | Cao |
| FR-17 | Lưu API key qua kho khoá của hệ điều hành | Cao |
| FR-18 | Giao diện song ngữ Việt / Anh, đổi bất kỳ lúc nào | TB |
| FR-19 | Đổi tên cuộc họp | Thấp |

| Mã | Yêu cầu phi chức năng | Ngưỡng |
|---|---|---|
| NFR-01 | Độ trễ từ lúc nói đến khi hiện text tạm | ≤ 1,5 giây |
| NFR-02 | Ghi một segment xuống đĩa | ≤ 50 ms, không chặn UI |
| NFR-03 | Bộ nhớ sau 3 giờ ghi liên tục | ≤ 500 MB, không tăng tuyến tính |
| NFR-04 | API key không xuất hiện trong renderer, log, hay file plaintext | Tuyệt đối |
| NFR-05 | Crash bất kỳ lúc nào chỉ được mất tối đa 1 segment cuối | Tuyệt đối |
| NFR-06 | CSP chặn mọi `connect-src` ngoài danh sách cho phép | Tuyệt đối |

## 1.2 Ngoài phạm vi (nêu rõ để bảo vệ về sau)

- ~~**ASR offline.** Interface `ASRProvider` đã chừa chỗ, nhưng v2 không có
  provider offline.~~ → **ĐÃ LÀM sau v2** (xem 1.5): provider `WhisperASR` gọi
  server OpenAI-compatible local. README được nói "offline" **chỉ khi** dùng
  Whisper local (+ LLM local) — vẫn **không được** nói "no cloud upload" cho cấu
  hình mặc định Soniox.
- **Thu âm hệ thống trên macOS không cần cài thêm.** Cần BlackHole hoặc
  tương đương. Test chỉ xác nhận app báo đúng, không tự làm được.
- Đồng bộ nhiều máy, tài khoản người dùng, chia sẻ cuộc họp.
- Chỉnh sửa nội dung transcript bằng tay.
- Dịch realtime (Soniox có hỗ trợ, nhưng để v3).

## 1.3 Câu hỏi cần chốt trước khi code

**Đã đóng toàn bộ.** Q1–Q6 đã được chốt thành QĐ-01…QĐ-06 ở mục 1.4. Không
còn hạng mục nào chặn việc bắt đầu Phase 0.

Câu hỏi mới phát sinh trong quá trình triển khai phải được ghi vào đây theo
cùng định dạng, và không được tự giả định rồi viết kết quả mong đợi theo ý
mình.

## 1.4 Quyết định đã chốt

### QĐ-01 — ASR chết không dừng ghi âm

*Chốt ngày 16/08/2026. Thay thế Q1.*

Khi ASR hỏng hẳn (hết 5 lần thử lại, hoặc lỗi không phục hồi được như sai
API key), cuộc họp **vẫn tiếp tục ghi âm**. Chỉ transcript dừng.

Hệ quả bắt buộc lên thiết kế:

| Mã | Hệ quả |
|---|---|
| FR-20 | Trạng thái ASR tách hoàn toàn khỏi trạng thái cuộc họp. Cuộc họp chỉ rời `recording` khi người dùng bấm Dừng |
| FR-21 | Đếm chính xác số ms audio không được transcribe, lưu vào `meeting.droppedAudioMs` |
| FR-22 | UI hiện cảnh báo thường trực khi transcript đã dừng; đồng hồ vẫn chạy, nút Dừng vẫn hoạt động bình thường |
| FR-23 | Dừng cuộc họp sau khi ASR chết vẫn cho status `stopped`, **không** phải `error` |
| FR-24 | Trang chi tiết hiển thị rõ "N phút không có transcript" khi `droppedAudioMs > 0` |

Trạng thái `error` của cuộc họp từ nay chỉ còn đúng một nguyên nhân: **không
khởi tạo nổi phiên ghi âm** (thiếu key, không mở được mic). Đã ghi được một
byte audio thì cuộc họp không bao giờ rơi vào `error`.

**Mở ra cho v2.1:** vì `audio.wav` luôn đầy đủ, có thể thêm chức năng
"transcribe lại từ file" dùng Soniox Async API để lấp đoạn đã mất. Thiết kế
hiện tại không được chặn đường này.

### QĐ-02 — Cuộc họp rỗng thì xoá luôn

*Chốt ngày 16/08/2026. Thay thế Q2.*

Cuộc họp không có segment nào thì xoá hẳn khỏi đĩa, không để lại rác trong
danh sách lịch sử. **Nhưng "rỗng" phải định nghĩa chặt**, vì QĐ-01 tạo ra
một trường hợp 0 segment mà tuyệt đối không được xoá.

| Điều kiện | R1 | R2 | R3 |
|---|---|---|---|
| Có ≥ 1 segment | Không | Không | Có |
| `droppedAudioMs` > 0 | Không | Có | – |
| **Hành động** | | | |
| Xoá cả thư mục, không hỏi | X | | |
| Giữ lại, cảnh báo không có transcript | | X | |
| Giữ lại bình thường | | | X |

R2 là cột quan trọng nhất: ASR chết ngay từ đầu → 0 segment, nhưng file WAV
là thứ duy nhất còn lại của cuộc họp đó. Xoá là mất vĩnh viễn.

| Mã | Yêu cầu |
|---|---|
| FR-25 | Dừng phiên có 0 segment và `droppedAudioMs` = 0 → xoá thư mục, `stop()` trả `null` |
| FR-26 | Khôi phục sau crash: 0 segment và thời lượng < 5 giây → xoá; dài hơn thì giữ |
| FR-27 | Xoá là im lặng, không hỏi xác nhận — người dùng không mất gì |

**Vì sao luồng khôi phục dùng ngưỡng khác:** crash làm mất `droppedAudioMs`
đang giữ trong bộ nhớ, nên không phân biệt được "im lặng" với "ASR chết".
Lấy thời lượng làm thước đo thay thế, và chọn ngưỡng thấp (5 giây) để
nghiêng về phía giữ lại.

### QĐ-03 — Transcript dài thì chia nhỏ tóm tắt nhiều lượt

*Chốt ngày 16/08/2026. Thay thế Q3.*

Transcript vượt context window thì **chia nhỏ và tóm tắt nhiều lượt
(map-reduce)**. Cắt bớt chỉ là chốt chặn cuối khi vượt trần 20 khối.

```
transcript  →  khối 1 ─┐
               khối 2 ─┼→ tóm tắt cục bộ ─┐
               khối 3 ─┘                  ├→ gộp → tóm tắt cuối
                                          ┘
     map (n lượt gọi)                reduce (1 lượt)
```

| Mã | Yêu cầu |
|---|---|
| FR-28 | Chia khối theo ranh giới segment, **không bao giờ** cắt giữa lời của một người |
| FR-29 | Chỉ dùng 60% context window cho transcript, chừa chỗ cho prompt và output |
| FR-30 | Báo trước số lượt gọi API; trên 3 lượt thì hỏi xác nhận trước khi chạy |
| FR-31 | Lưu tạm kết quả từng khối xuống đĩa; thử lại chỉ chạy các khối còn thiếu |
| FR-32 | Hiện tiến độ theo dạng "đang xử lý phần i/n" |
| FR-33 | Vượt 20 khối thì cắt phần dư và **nói rõ** đã bỏ bao nhiêu segment |
| FR-34 | Lỗi giữa chừng thì lùi status về `stopped`, không kẹt ở `summarizing` |

**Ba lý do chi phối thiết kế:**

1. Mỗi lượt là tiền thật. Cuộc họp 3 tiếng có thể thành 8–10 lượt gọi, người
   dùng phải biết trước chứ không phải nhận hoá đơn sau.
2. Lỗi ở lượt thứ 9/10 mà phải làm lại từ đầu là không chấp nhận được — nên
   có cache theo khối.
3. Ước lượng token luôn có sai số. Dùng hệ số bi quan (2 ký tự = 1 token) vì
   tiếng Việt có dấu tốn token hơn tiếng Anh nhiều; ước lượng thừa chỉ tốn
   thêm một lượt, ước lượng thiếu thì hỏng cả lượt.

**Bỏ hẳn mock summary của v1.** Bản cũ trả về nội dung giả trông y như thật
khi thiếu API key. Người dùng đọc và tưởng đó là tóm tắt cuộc họp của mình.
Thiếu key thì báo thiếu key.

### QĐ-04 — Thời gian chờ khi bấm Dừng

*Chốt ngày 16/08/2026 (giao cho bên triển khai tự quyết). Thay thế Q4.*

Thời gian chờ phụ thuộc **có gì để chờ hay không**, không phải một con số
cố định.

| Trạng thái ASR lúc bấm Dừng | Chờ | Lý do |
|---|---|---|
| `listening` | tối đa **5 giây** | Server còn giữ token chưa final. Gửi frame rỗng, chờ flush |
| `connecting` | **0 giây** | Chưa có phiên nào, không có gì để flush |
| `reconnecting` | **0 giây** | `flushPending()` đã chạy lúc mất kết nối |
| `error` | **0 giây** | Đã chốt hết từ trước |

| Mã | Yêu cầu |
|---|---|
| FR-35 | Dừng khi `listening`: gửi frame rỗng, chờ `finished`, trần 5 giây |
| FR-36 | Dừng khi không có kết nối mở: thoát ngay, không chờ |
| FR-37 | Quá 5 giây mà server im lặng: chốt token đang có, đóng phiên, không treo UI |
| FR-38 | `stop()` luôn resolve trong 5 giây ở mọi tình huống |

**Vì sao không phải 3 giây như đề xuất ban đầu:** đề xuất đó sai. Khi mất
kết nối, `scheduleReconnect()` gọi `flushPending()` ngay tại thời điểm đó,
nên mọi token đã final đều đã ghi xuống đĩa trước khi vào `reconnecting`.
Audio phát ra trong lúc reconnecting thì bị bỏ và đếm vào `droppedAudioMs`,
không nằm trong buffer nào. Chờ thêm không cứu được gì — chỉ bắt người dùng
nhìn spinner vô ích khi họ đã ra lệnh dừng.

**Vì sao 5 giây chứ không phải 10:** flush thực tế xong dưới 2 giây. 10 giây
là con số tuỳ tiện tôi đặt lúc viết nháp. Người dùng đã bấm Dừng thì mong
đợi là dừng ngay; 5 giây đã là biên rộng cho mạng chậm.

**Nguyên tắc đằng sau:** người dùng ra lệnh dừng thì phải được dừng. Chờ chỉ
chính đáng khi việc chờ cứu được dữ liệu của họ.

### QĐ-05 — Đổi tên người nói không tự sinh lại tóm tắt

*Chốt ngày 16/08/2026. Thay thế Q5.*

Đổi tên người nói sau khi đã có tóm tắt: **không tự sinh lại**. Đánh dấu tóm
tắt là đã cũ và hiện lời mời để người dùng tự quyết.

| Mã | Yêu cầu |
|---|---|
| FR-39 | Đổi tên khi đã có tóm tắt → đặt `summaryStale = true`, giữ nguyên nội dung tóm tắt cũ |
| FR-40 | Đổi tên khi chưa có tóm tắt → không đặt cờ, không có gì thay đổi |
| FR-41 | UI hiện dải "Tên người nói đã đổi sau khi tạo tóm tắt" kèm nút Tạo lại |
| FR-42 | Đổi tên phải **xoá cache map-reduce** của cuộc họp đó |
| FR-43 | Tạo lại tóm tắt thành công → `summaryStale = false` |
| FR-44 | Tên người nói để trống bị từ chối |

**Vì sao không tự sinh lại:**

1. **Tiền.** Sau QĐ-03, tạo lại một cuộc họp dài là 9–10 lượt gọi API. Đổi
   tên là thao tác lặp — đổi ba người là ba lần, tự sinh lại thành 30 lượt
   gọi cho việc mà người dùng coi là sửa nhãn.
2. **Người dùng có thể đã copy tóm tắt cũ đi rồi.** Tự ý ghi đè là mất.
3. **Đổi tên thường theo cụm.** Người dùng đặt tên cho tất cả người nói một
   lượt rồi mới xem lại. Sinh lại sau mỗi lần đổi là lãng phí.

**FR-42 là chỗ dễ thành bug ngầm nhất trong cả bản này.** Cache map-reduce
lưu các bản tóm tắt cục bộ đã **nhúng sẵn tên người nói cũ** vào nội dung
văn bản. Không xoá cache thì bấm "Tạo lại" vẫn dựng ra tóm tắt mang tên cũ —
sai mà không có bất kỳ dấu hiệu nào trên giao diện, và chỉ lộ ra khi có
người đọc kỹ đối chiếu. Đây là loại lỗi mà test tự động phải bắt, vì mắt
người rất dễ bỏ qua.

### QĐ-06 — Giới hạn độ dài tên

*Chốt ngày 16/08/2026 (giao cho bên triển khai tự quyết). Thay thế Q6.*

| Trường | Giới hạn | Căn cứ |
|---|---|---|
| Tên cuộc họp | **200 ký tự** | Đủ cho tiêu đề mô tả kèm ngày và tên nhóm; vẫn hiển thị được trong danh sách |
| Tên người nói | **50 ký tự** | Họ tên đầy đủ tiếng Việt dài nhất khoảng 40 ký tự; 50 là biên rộng mà nhãn vẫn không vỡ bố cục |

| Mã | Yêu cầu |
|---|---|
| FR-45 | Đếm theo **ký tự người dùng nhìn thấy**, không phải byte, không phải UTF-16 code unit |
| FR-46 | Chuẩn hoá **NFC trước khi đếm** |
| FR-47 | Bỏ ký tự điều khiển; gộp mọi khoảng trắng liên tiếp thành một dấu cách |
| FR-48 | Vượt giới hạn thì **từ chối kèm số ký tự hiện tại**, không tự cắt bớt |
| FR-49 | UI lấy giới hạn từ `app:limits`, không hardcode |

**Ba cái bẫy mà hai con số trên không nói ra được — mới là phần quan trọng:**

1. **Đếm byte thay vì ký tự.** "Nguyễn" là 6 ký tự nhưng 9 byte UTF-8. Đếm
   byte thì chuỗi tiếng Việt bị cắt sớm hơn nhiều so với người dùng tưởng.
   Đây là bug kinh điển của hệ thống Việt Nam.

2. **Đếm code point mà không chuẩn hoá.** "ế" có hai cách biểu diễn Unicode:
   NFC là 1 code point, NFD là "e" + 2 dấu tổ hợp = 3 code point. macOS trả
   về NFD khi copy từ Finder, Windows thường NFC. Không chuẩn hoá thì cùng
   một cái tên hợp lệ trên máy này lại bị từ chối trên máy kia — và bug này
   chỉ xuất hiện trên một nền tảng, rất khó tái hiện.

3. **Ký tự điều khiển lọt vào khi dán.** Xuống dòng trong tên cuộc họp làm
   vỡ bố cục danh sách và hỏng file Markdown xuất ra.

Thứ tự xử lý bắt buộc: chuẩn hoá NFC → bỏ ký tự điều khiển → gộp khoảng
trắng → cắt hai đầu → **rồi mới** đếm.

**Vì sao từ chối chứ không tự cắt:** tự cắt tên người là thay đổi dữ liệu
người dùng mà không hỏi. Báo rõ "tối đa 50 ký tự, hiện tại 63" để họ tự
quyết bỏ chữ nào.

---

## 1.5 Bổ sung sau khi chốt v2

Ghi lại các thay đổi làm **sau** bản đặc tả gốc, để không lẫn "đã chốt" với
"thêm sau". Mọi hạng mục dưới đây đều có test đi kèm.

### A. Provider ASR local Whisper (mở rộng FR-05)
- `WhisperASR` (`asr/whisper.ts`) thoả đúng interface `ASRProvider` — **batch**:
  buffer PCM theo cửa sổ (mặc định 5 s) → gói WAV → POST `HttpTranscriber` lên
  endpoint OpenAI-compatible `/v1/audio/transcriptions` → phát `Segment`. Không
  token tạm (không FR-06), không diarization (mọi segment người nói `"1"`).
- **Chọn provider**: `Settings.getASR/setASR` lưu `{provider, endpoint, model}`
  (mặc định `soniox`, tương thích ngược). `index.ts` `makeAsr()` là nơi duy nhất
  biết tên provider. `createAsr` async.
- **Key theo provider**: Soniox bắt buộc key; Whisper/OpenAI-compatible key tuỳ
  chọn (local không cần, đám mây cần). `StartConditions.requiresKey` tách gate
  "thiếu key" khỏi tên provider; key ASR đám mây ở kho khoá riêng `secrets-asr.json`.
- Bất biến BB-1/BB-4/BB-5 vẫn áp cho Whisper. Lỗi transcribe → `onError`, không
  dừng ghi (QĐ-01).
- Lưu ý: DashScope (Qwen ASR đám mây) dùng `/compatible-mode/v1/chat/completions`
  (audio trong message chat), **không** phải `/v1/audio/transcriptions` → muốn
  dùng Qwen3-ASR phải tự host server chuẩn OpenAI. Xem `docs/HUONG-DAN-CAI-DAT.md` §4.

### B. Cứng hoá bảo mật (từ đợt review hiệu năng + bảo mật)
- **S1 (Critical) path traversal**: `meetingId`/`speakerId` do renderer gửi lên
  được kiểm `isSafeId` (`validation.ts`) trước khi ghép đường dẫn; chốt tại
  `store.meetingDir()` + kiểm chứa trong `meetings/`.
- Chặn `will-navigate` rời bundle; kiểm scheme `http(s)` cho endpoint LLM/ASR.
- Backpressure cho buffer Whisper (chặn phình bộ nhớ khi endpoint chậm/treo).

### C. Icon & hạ tầng
- Icon app microphone (`build-resources/icon.png`, `npm run icon:build`), gán
  dock/window ở dev; bản đóng gói dùng icon do electron-builder nhúng.

# PHẦN 2 — THIẾT KẾ

## 2.1 Phân rã module và ranh giới test

| Module | Trách nhiệm | Mức test chính |
|---|---|---|
| `asr/types.ts` | Hợp đồng chung | Chỉ compile |
| `asr/soniox.ts` | Protocol Soniox, gom token, reconnect | Unit + tích hợp với fake server |
| `asr/whisper.ts` | Provider Whisper batch + `HttpTranscriber` (bổ sung 1.5A) | Unit (transcriber tiêm) |
| `settings.ts` | Cấu hình không bí mật: LLM + ASR (provider/endpoint/model) | Unit (thư mục tạm) |
| `store.ts` | JSONL, WAV, ghi nguyên tử, `isSafeId` chốt đường dẫn | Unit (tạo thư mục tạm) |
| `secrets.ts` | safeStorage (3 kho khoá) | Unit (mock safeStorage) |
| `session.ts` | Điều phối audio → ASR + WAV → store | Tích hợp |
| `ipc.ts` | Ranh giới main ↔ renderer | Tích hợp |
| `audio/capture.ts` | Worklet, quyền, trộn nguồn | E2E + tay (cần thiết bị thật) |
| UI (3 trang) | Hiển thị, thao tác | E2E |

Ranh giới quan trọng nhất — nơi lỗi hay tụ — là ba điểm bàn giao:
`capture → session`, `soniox → store`, `store → UI`. Bản v1 vỡ chính ở điểm
thứ hai.

## 2.2 Vòng đời cuộc họp

| Trạng thái \ Sự kiện | Dừng | ASR lỗi | Sinh tóm tắt | Tóm tắt xong | App crash |
|---|---|---|---|---|---|
| `recording` | → `stopped` | **giữ `recording`** (QĐ-01) | *không hợp lệ* | *không hợp lệ* | kẹt `recording` |
| `stopped` | *không hợp lệ* | *không hợp lệ* | → `summarizing` | *không hợp lệ* | — |
| `summarizing` | *không hợp lệ* | *không hợp lệ* | *không hợp lệ* | → `done` / lùi `stopped` | kẹt `summarizing` |
| `done` | *không hợp lệ* | *không hợp lệ* | → `summarizing` | — | — |
| `error` | *không hợp lệ* | *không hợp lệ* | → `summarizing` | → `done` | — |

Ô "không hợp lệ" phải bị từ chối tường minh, không được văng exception chưa
bắt hay âm thầm cho qua. `recording` và `summarizing` bị kẹt sau crash là đầu
vào của FR-16.

## 2.3 Vòng đời phiên ASR

```
idle → connecting → listening ⇄ reconnecting → error
                        │                        │
                        └────────→ finished ←────┘
```

Bất biến phải giữ:

- **BB-1:** `pushAudio` khi không ở `listening` thì audio vẫn vào WAV, chỉ bỏ
  phần gửi mạng. Không bao giờ mất audio.
- **BB-2:** Token `is_final: true` chỉ được phát ra đúng một lần.
- **BB-3:** `reconnectAttempts` không được đặt lại trong `connect()`, chỉ đặt
  lại khi kết nối **thành công**. (Bug v1: reset trong start → reconnect vô hạn.)
- **BB-4:** Sau `stop()`, không có callback nào được gọi nữa.
- **BB-5:** `baseMs` cộng dồn qua mỗi lần xoay kết nối, để timestamp segment
  liên tục thay vì nhảy về 0.

Áp cho **cả hai** provider. Whisper là batch nên không đi qua `connecting`/
`reconnecting`: `start()` → `listening`, `stop()` flush cửa sổ cuối → `finished`;
không có token tạm (FR-06 không áp). BB-1/BB-4/BB-5 vẫn giữ (xem 1.5A).

## 2.4 Bảng quyết định — bắt đầu ghi âm

| Điều kiện | R1 | R2 | R3 | R4 | R5 |
|---|---|---|---|---|---|
| Có Soniox API key | Có | Không | Có | Có | Có |
| Có quyền micro | Có | – | Không | Có | Có |
| Kết nối được Soniox | Có | – | – | Không | Có |
| Đang có phiên chạy | Không | Không | Không | Không | Có |
| **Hành động** | | | | | |
| Bắt đầu ghi bình thường | X | | | | |
| Chặn, mở màn hình Cài đặt | | X | | | |
| Chặn, hướng dẫn cấp quyền OS | | | X | | |
| Ghi audio, transcript báo lỗi | | | | X | |
| Từ chối, giữ nguyên phiên cũ | | | | | X |

R4 là quyết định nghiệp vụ quan trọng: **mất mạng không chặn ghi âm.**

> Bảng trên cho provider Soniox. Với **Whisper local**, không cần key nên R2
> (chặn vì thiếu key) không áp: `requiresKey=false`, chỉ còn kiểm quyền mic và
> phiên đang chạy (xem 1.5A).

## 2.5 Phân loại lỗi và thông báo

Phân nhánh theo `error_type` của Soniox (ổn định), không theo `error_message`.

| Nguồn | Có tự phục hồi | Thông báo cho người dùng |
|---|---|---|
| `unauthenticated` | Không | "API key không hợp lệ. Kiểm tra lại trong Cài đặt." |
| `*_budget_exhausted` | Không | "Tài khoản Soniox đã hết hạn mức." |
| `limit_exceeded` | Có, chờ lâu hơn | "Vượt giới hạn phiên đồng thời. Thử lại sau ít phút." |
| `service_unavailable`, `internal_error`, `request_timeout` | Có | "Đang kết nối lại (n/5)" |
| `max_duration_reached` | Có, mở phiên mới | "Đang làm mới phiên" |
| Mic bị từ chối | Không | "Chưa được cấp quyền micro. Mở cài đặt hệ thống để bật." |
| Không có kho khoá OS | Không | "Hệ thống không có kho khoá an toàn. Key sẽ lưu dạng văn bản thường." |

Nguyên tắc viết thông báo: nói chuyện gì xảy ra và làm gì tiếp theo. Không
xin lỗi, không mơ hồ.

---

# PHẦN 3 — CHIẾN LƯỢC KIỂM THỬ (làm trước code)

## 3.1 Nền tảng bắt buộc: fake Soniox server

Đây là hạng mục **đầu tiên** phải làm, trước cả `soniox.ts`. Một WebSocket
server cục bộ nói đúng protocol Soniox và có công tắc dựng mọi tình huống:

| Kịch bản fake server | Dùng cho test |
|---|---|
| Trả token final/non-final theo kịch bản định sẵn | FR-06, FR-07 |
| Đóng kết nối đột ngột giữa chừng | FR-09, BB-3, BB-5 |
| Trả `error_code` với từng `error_type` | Bảng 2.5 |
| Im lặng không phản hồi sau khi nhận config | Timeout kết nối |
| Trả `finished: true` rồi đóng | FR-11 |
| Đếm và kiểm tra byte audio nhận được | FR-03 |

Không có nó thì: test phải gọi API thật (tốn tiền, chậm, phụ thuộc mạng), và
những tình huống quan trọng nhất — rớt mạng, quá hạn mức, chạm trần phiên —
**không thể dựng được**. Đây chính là lý do protocol sai của v1 chưa bao giờ
bị phát hiện.

## 3.2 Phân tầng

| Tầng | Công cụ | Phạm vi | Chạy khi |
|---|---|---|---|
| Unit | Vitest | Gom token, WAV header, JSONL, secrets, format | Mỗi lần lưu file |
| Tích hợp | Vitest + fake WS | `soniox.ts`, `session.ts`, `ipc.ts` | Mỗi commit |
| E2E | Playwright cho Electron | 3 luồng cốt lõi, dùng audio file thay mic | Mỗi PR |
| Tay | Checklist theo OS | Thiết bị âm thanh, quyền OS, kho khoá | Trước mỗi release |

Thứ tự tự động hoá theo mức ổn định: tầng service trước (protocol ít đổi,
chạy nhanh), rồi luồng chính trên UI, phần còn lại chạy tay. Giao diện còn
đang đổi thì chưa đáng tự động hoá.

## 3.3 Bộ test case cốt lõi

Kỹ thuật dùng: **giá trị biên** (kích thước khối audio, số lần reconnect, số
segment, độ dài chuỗi tiếng Việt), **bảng quyết định** (mục 2.4), **chuyển
trạng thái** (mục 2.2 và 2.3), **phân vùng tương đương** (loại lỗi).

### Gom token → segment (FR-07)

| ID | Tiêu đề | Dữ liệu | Kết quả mong đợi |
|---|---|---|---|
| TC-SEG-001 | Một người nói, nhiều token final | 5 token, speaker "1" | Chưa phát segment nào (nhóm cuối luôn giữ lại) |
| TC-SEG-002 | Đổi người nói giữa chừng | 3 token spk "1", 2 token spk "2" | Phát đúng 1 segment của "1", giữ lại nhóm "2" |
| TC-SEG-003 | Token đầu tiên đã đổi speaker | token[0] spk "2" | Không cắt, vì chưa có nhóm trước |
| TC-SEG-004 | Nhận `finished: true` | còn 2 token chưa phát | Flush nốt thành 1 segment |
| TC-SEG-005 | Token final rỗng text | `text: ""` | Bỏ qua, không tạo segment rỗng |
| TC-SEG-006 | Token không có field `speaker` | thiếu `speaker` | Mặc định "1", không văng lỗi |
| TC-SEG-007 | Non-final không được persist | chỉ token `is_final: false` | `segments.jsonl` vẫn rỗng |
| TC-SEG-008 | Token final phát đúng một lần | server gửi lại token đã final | Không nhân đôi segment (BB-2) |
| TC-SEG-009 | Đổi speaker mỗi token | 10 token luân phiên "1"/"2" | 9 segment, mỗi segment 1 token |
| TC-SEG-010 | Timestamp sau khi xoay kết nối | đóng WS ở 60 s, nối lại, token mới | `startMs` tiếp tục từ ~60000, không về 0 (BB-5) |

### Kết nối lại (FR-09)

| ID | Tiêu đề | Dữ liệu | Kết quả mong đợi |
|---|---|---|---|
| TC-RC-001 | Rớt lần 1, nối lại được | server đóng 1 lần | Chờ 1 s, nối lại, state về `listening` |
| TC-RC-002 | Backoff luỹ thừa | đóng 4 lần liên tiếp | Khoảng chờ 1, 2, 4, 8 s |
| TC-RC-003 | Biên: lần thứ 5 | đóng 5 lần | Lần 5 vẫn thử |
| TC-RC-004 | Biên: lần thứ 6 | đóng 6 lần | Dừng, state `error`, thông báo có nhắc audio vẫn được lưu |
| TC-RC-005 | Nối lại thành công đặt lại bộ đếm | đóng 3 lần, nối được, đóng tiếp | Bộ đếm về 0, lại có đủ 5 lần (BB-3) |
| TC-RC-006 | Audio trong lúc reconnect | đẩy PCM khi đang `reconnecting` | WAV nhận đủ byte, không văng lỗi (BB-1) |
| TC-RC-007 | Dừng trong lúc reconnect | gọi `stop()` khi đang chờ backoff | Huỷ timer, không nối lại, resolve **ngay** (< 100 ms) |
| TC-RC-008 | Lỗi không phục hồi được | server trả `unauthenticated` | **Không** thử nối lại, báo lỗi ngay |

### Ghi âm sống sót khi ASR chết (QĐ-01, FR-20…24)

Đây là bộ test bảo vệ quyết định vừa chốt. Kỹ thuật: chuyển trạng thái +
giá trị biên trên `droppedAudioMs`.

| ID | Tiêu đề | Dữ liệu | Kết quả mong đợi |
|---|---|---|---|
| TC-Q1-001 | ASR chết hẳn, cuộc họp vẫn ghi | fake server đóng 6 lần | `meeting.status` vẫn là `recording`; WAV tiếp tục lớn dần |
| TC-Q1-002 | Dừng sau khi ASR chết | ASR chết ở giây 30, dừng ở giây 60 | Status `stopped` (không phải `error`); WAV dài đúng 60 s |
| TC-Q1-003 | Đếm audio bị mất | ASR chết ở giây 30, dừng ở giây 60 | `droppedAudioMs` ≈ 30000, sai số ≤ 200 ms |
| TC-Q1-004 | Biên: ASR chết ngay từ đầu | sai API key | `droppedAudioMs` ≈ toàn bộ thời lượng; vẫn có file WAV mở được |
| TC-Q1-005 | Biên: ASR không bao giờ chết | phiên sạch | `droppedAudioMs` = 0; UI không hiện cảnh báo |
| TC-Q1-006 | Không đếm nhầm lúc reconnect thành công | rớt 1 lần, nối lại được | Chỉ cộng đúng khoảng thời gian mất kết nối, không cộng cả phiên |
| TC-Q1-007 | Segment trước khi ASR chết vẫn còn | 3 segment rồi ASR chết | `segments.jsonl` giữ đủ 3, không bị xoá hay ghi đè |
| TC-Q1-008 | Cảnh báo thường trực trên UI | ASR chết | Banner hiện và **không tự biến mất**; đồng hồ vẫn chạy; nút Dừng vẫn bấm được |
| TC-Q1-009 | Trang chi tiết báo phần thiếu | `droppedAudioMs` = 90000 | Hiện "1 phút 30 giây không có transcript" |
| TC-Q1-010 | Không khởi tạo được phiên | thiếu API key ngay từ đầu | Status `error`; **không** tạo file WAV rỗng rác |

### Xoá cuộc họp rỗng (QĐ-02, FR-25…27)

Kỹ thuật: bảng quyết định ở QĐ-02 (mỗi cột một case) + giá trị biên quanh
ngưỡng 5 giây của luồng khôi phục.

| ID | Tiêu đề | Dữ liệu | Kết quả mong đợi |
|---|---|---|---|
| TC-Q2-001 | Rỗng thật, xoá luôn (cột R1) | ghi 20 s im lặng, ASR sống suốt | Thư mục bị xoá; `stop()` trả `null`; Lịch sử không có bản ghi mới |
| TC-Q2-002 | ASR chết, 0 segment (cột R2) | sai API key, ghi 60 s | Thư mục **còn nguyên**; `audio.wav` dài 60 s; UI cảnh báo không có transcript |
| TC-Q2-003 | Có segment, giữ bình thường (cột R3) | 3 segment | Giữ nguyên, status `stopped` |
| TC-Q2-004 | Biên: đúng 1 segment | 1 segment | **Không** xoá |
| TC-Q2-005 | Biên: `droppedAudioMs` = 1 ms | ASR chết đúng 1 khối 100 ms | Không xoá — mọi giá trị > 0 đều giữ |
| TC-Q2-006 | Xoá là xoá sạch | sau TC-Q2-001 | Không còn `meeting.json`, `segments.jsonl`, `audio.wav`, và không còn file `.tmp` sót lại |
| TC-Q2-007 | Khôi phục: biên 4,9 giây | crash, WAV 4900 ms, 0 segment | Xoá |
| TC-Q2-008 | Khôi phục: biên 5,0 giây | crash, WAV 5000 ms, 0 segment | **Giữ** — ngưỡng là "nhỏ hơn 5 giây" |
| TC-Q2-009 | Khôi phục: dài nhưng 0 segment | crash, WAV 2 tiếng, 0 segment | Giữ; đây là ca ASR chết sau crash |
| TC-Q2-010 | Khôi phục: có segment, rất ngắn | crash, WAV 2 s, 1 segment | Giữ — có segment thì ngưỡng thời lượng không áp dụng |
| TC-Q2-011 | Xoá không đụng cuộc họp khác | 3 cuộc họp, cuộc giữa rỗng | Chỉ cuộc rỗng biến mất, hai cuộc kia nguyên vẹn |

### Tóm tắt map-reduce (QĐ-03, FR-28…34)

Kỹ thuật: giá trị biên quanh ngưỡng chia khối và trần 20 khối, phân vùng
tương đương cho lỗi LLM. Dùng LLM giả (mock endpoint) cho toàn bộ bộ này —
gọi thật thì không dựng được ca lỗi và tốn tiền mỗi lần chạy CI.

| ID | Tiêu đề | Dữ liệu | Kết quả mong đợi |
|---|---|---|---|
| TC-SUM-001 | Biên: vừa đúng 1 khối | transcript = 60% context | 1 lượt gọi, không qua đường map-reduce |
| TC-SUM-002 | Biên: vượt 1 token | transcript = 60% context + 1 | 2 khối → 3 lượt gọi (2 map + 1 reduce) |
| TC-SUM-003 | Không cắt giữa segment | segment nằm vắt qua ranh giới khối | Segment đó nguyên vẹn trong đúng một khối |
| TC-SUM-004 | Segment đơn dài hơn cả budget | 1 segment khổng lồ | Đứng riêng một khối, không văng lỗi, không mất |
| TC-SUM-005 | Biên: đúng 20 khối | vừa chạm trần | Không cắt gì, `truncated` = false |
| TC-SUM-006 | Biên: 21 khối | vượt trần 1 | Cắt còn 20, `droppedSegments` > 0, `truncated` = true |
| TC-SUM-007 | Ước lượng chi phí trước khi chạy | 5 khối | `planSummary` trả `apiCalls` = 6, `needsConfirmation` = true |
| TC-SUM-008 | Biên: đúng 3 khối | ngưỡng xác nhận | `needsConfirmation` = false |
| TC-SUM-009 | Biên: 4 khối | trên ngưỡng 1 | `needsConfirmation` = true |
| TC-SUM-010 | Cache khi lỗi giữa chừng | LLM lỗi ở khối 4/6 | `summary-partials.json` giữ 3 kết quả đầu |
| TC-SUM-011 | Thử lại chỉ chạy khối còn thiếu | tiếp nối TC-SUM-010 | Chỉ gọi 3 lượt map còn lại + 1 reduce, không gọi lại 3 khối đầu |
| TC-SUM-012 | Cache bị xoá sau khi xong | tóm tắt thành công | Không còn `summary-partials.json` |
| TC-SUM-013 | Lỗi không kẹt trạng thái | LLM trả 500 | Status lùi về `stopped`, nút Tạo tóm tắt bấm lại được |
| TC-SUM-014 | Thiếu API key | chưa cấu hình | Báo "Chưa cấu hình API key", **không** trả nội dung giả nào |
| TC-SUM-015 | Sai API key | 401 | "API key tóm tắt không hợp lệ. Kiểm tra lại trong Cài đặt." |
| TC-SUM-016 | Quá thời gian chờ | LLM im lặng 2 phút | Báo timeout, status lùi `stopped` |
| TC-SUM-017 | Mô hình trả nội dung rỗng | `content` = "" | Báo lỗi rõ ràng, không lưu tóm tắt rỗng |
| TC-SUM-018 | Ước lượng token tiếng Việt | 1000 ký tự có dấu | Ước lượng ≥ số token thật (được phép thừa, cấm thiếu) |
| TC-SUM-019 | Tiến độ báo đúng | 6 khối | Nhận đủ sự kiện mapping 1/6…6/6 rồi reducing 1/1 |
| TC-SUM-020 | Tên người nói vào prompt | đã đổi tên "1" → "Anh Tuấn" | Nội dung gửi LLM chứa "Anh Tuấn", không phải "Người nói 1" |

### Dừng phiên (QĐ-04, FR-35…38)

Kỹ thuật: chuyển trạng thái (dừng từ mỗi trạng thái ASR) + giá trị biên
quanh trần 5 giây.

| ID | Tiêu đề | Dữ liệu | Kết quả mong đợi |
|---|---|---|---|
| TC-STOP-001 | Dừng khi đang listening | server flush trong 1 s | Nhận nốt token cuối, `stop()` resolve sau ~1 s |
| TC-STOP-002 | Biên: server flush ở 4,9 s | fake server chậm | Vẫn nhận đủ token, không bị cắt |
| TC-STOP-003 | Biên: server im lặng quá 5 s | fake server không trả `finished` | Resolve ở ~5 s, token đang pending vẫn được chốt thành segment |
| TC-STOP-004 | Dừng khi đang reconnecting | đang chờ backoff | Resolve < 100 ms, không có lượt nối lại nào nữa |
| TC-STOP-005 | Dừng khi đang connecting | WS chưa open | Resolve < 100 ms, socket bị terminate |
| TC-STOP-006 | Dừng sau khi ASR chết hẳn | hết 5 lần thử | Resolve < 100 ms |
| TC-STOP-007 | Không mất token đã final | 3 token final pending lúc dừng | Đủ 3 vào `segments.jsonl` ở mọi nhánh trên |
| TC-STOP-008 | Không callback sau khi dừng | server gửi thêm token sau `stop()` | Không segment mới nào được tạo (BB-4) |
| TC-STOP-009 | Dừng hai lần liên tiếp | gọi `stop()` 2 lần | Lần hai không lỗi, không nhân đôi segment |
| TC-STOP-010 | Trần thời gian tuyệt đối | mọi trạng thái | `stop()` luôn resolve ≤ 5 s (FR-38) |

### Đổi tên người nói (QĐ-05, FR-39…44)

Kỹ thuật: bảng quyết định trên hai điều kiện (đã có tóm tắt / đã có cache).

| ID | Tiêu đề | Dữ liệu | Kết quả mong đợi |
|---|---|---|---|
| TC-REN-001 | Đổi tên khi chưa có tóm tắt | `summary` = null | Tên đổi; `summaryStale` vẫn false |
| TC-REN-002 | Đổi tên khi đã có tóm tắt | `summary` có nội dung | `summaryStale` = true; nội dung tóm tắt cũ **giữ nguyên** |
| TC-REN-003 | Cache bị xoá khi đổi tên | có `summary-partials.json` | File bị xoá |
| TC-REN-004 | Tạo lại không dùng tên cũ | đổi "1"→"Anh Tuấn", tạo lại | Nội dung gửi LLM ở **mọi** khối đều chứa "Anh Tuấn"; không khối nào còn "Người nói 1" |
| TC-REN-005 | Tạo lại xoá cờ stale | sau TC-REN-002 | `summaryStale` = false |
| TC-REN-006 | Tên rỗng bị từ chối | `""` | Ném lỗi "Tên người nói không được để trống."; tên cũ giữ nguyên |
| TC-REN-007 | Tên chỉ có khoảng trắng | `"   "` | Bị từ chối như TC-REN-006 |
| TC-REN-008 | Cắt khoảng trắng thừa | `"  Anh Tuấn  "` | Lưu thành `"Anh Tuấn"` |
| TC-REN-009 | Tên tiếng Việt có dấu | `"Nguyễn Thị Hồng Ánh"` | Lưu và đọc lại đúng nguyên văn |
| TC-REN-010 | Đổi tên nhiều người liên tiếp | đổi 3 người | Chỉ 1 cờ stale, cache xoá 1 lần, **không** lượt gọi API nào |
| TC-REN-011 | Tên áp cho mọi segment | 10 segment của người "1" | Cả 10 hiện tên mới |
| TC-REN-012 | Tên còn sau khi khởi động lại | restart app | Tên mới vẫn còn |

### Giới hạn độ dài tên (QĐ-06, FR-45…49)

Kỹ thuật: giá trị biên (min-1, min, max, max+1) trên cả hai trường, cộng
phân vùng theo dạng biểu diễn Unicode. Bộ này chạy ở tầng unit, rất nhanh,
nên phủ dày.

| ID | Tiêu đề | Dữ liệu | Kết quả mong đợi |
|---|---|---|---|
| TC-LEN-001 | Biên: tên cuộc họp 199 ký tự | 199 ký tự ASCII | Chấp nhận |
| TC-LEN-002 | Biên: tên cuộc họp 200 ký tự | đúng 200 | Chấp nhận |
| TC-LEN-003 | Biên: tên cuộc họp 201 ký tự | 201 | Từ chối, thông báo nêu "tối đa 200 ký tự. Hiện tại 201." |
| TC-LEN-004 | Biên: tên người nói 49/50/51 | ba chuỗi | 49 và 50 chấp nhận, 51 từ chối |
| TC-LEN-005 | **200 ký tự tiếng Việt có dấu (NFC)** | "ế" × 200 dạng NFC | Chấp nhận — đây là ca bắt lỗi đếm byte |
| TC-LEN-006 | **200 ký tự tiếng Việt dạng NFD** | cùng chuỗi trên ở dạng NFD | Chấp nhận — cùng kết quả với TC-LEN-005 (FR-46) |
| TC-LEN-007 | NFC và NFD cho cùng kết quả lưu | hai dạng của cùng một tên | Chuỗi lưu xuống đĩa **giống hệt nhau** |
| TC-LEN-008 | Emoji trong tên | "Họp nhóm 🚀" | Chấp nhận, đếm emoji là 1 ký tự, không vỡ |
| TC-LEN-009 | Xuống dòng bị gộp | "Họp\nquý 3" | Lưu thành "Họp quý 3" |
| TC-LEN-010 | Tab và khoảng trắng liên tiếp | "Họp\t\t  quý" | Lưu thành "Họp quý" |
| TC-LEN-011 | Ký tự điều khiển bị bỏ | chuỗi có `\u0000` | Bị thay bằng dấu cách, không lưu nguyên |
| TC-LEN-012 | Biên: rỗng | `""` | Từ chối |
| TC-LEN-013 | Biên: 1 ký tự | `"A"` | Chấp nhận |
| TC-LEN-014 | Chỉ khoảng trắng | `"   "` | Từ chối như rỗng |
| TC-LEN-015 | Chuỗi rất dài dán từ clipboard | 10.000 ký tự | Từ chối gọn gàng, không treo, không lỗi 500 |
| TC-LEN-016 | UI và backend không lệch | đọc `app:limits` | maxLength của ô nhập khớp đúng 200 / 50 |

TC-LEN-006 là test case đáng giá nhất bộ này: nếu thiếu chuẩn hoá NFC, tên
hợp lệ gõ trên Windows sẽ bị từ chối trên macOS — lỗi chỉ xuất hiện trên một
nền tảng nên rất khó tái hiện nếu không có test.

### Lưu trữ và crash recovery (FR-08, FR-16, NFR-05)

| ID | Tiêu đề | Dữ liệu | Kết quả mong đợi |
|---|---|---|---|
| TC-ST-001 | Dòng JSONL cuối bị cắt | file kết thúc giữa chừng | Đọc được mọi dòng trước đó, bỏ dòng hỏng, không throw |
| TC-ST-002 | Biên: 0 segment | file rỗng | Trả mảng rỗng, không throw |
| TC-ST-003 | Biên: đúng 1 segment | 1 dòng | Trả 1 phần tử |
| TC-ST-004 | `meeting.json` hỏng | JSON không hợp lệ | Trả `null`, không làm sập danh sách lịch sử |
| TC-ST-005 | Ghi nguyên tử | kill process giữa lúc ghi meeting.json | File cũ còn nguyên, hoặc file mới hoàn chỉnh — không có trạng thái nửa vời |
| TC-ST-006 | Tìm cuộc họp dở dang | 1 cuộc `recording`, 2 cuộc `done` | Trả đúng 1 |
| TC-ST-007 | Header WAV sau khi dừng | ghi 16000 sample | Byte 4 = 32036, byte 40 = 32000, độ dài 1000 ms |
| TC-ST-008 | Biên: WAV 0 byte audio | dừng ngay khi vừa bắt đầu | Header hợp lệ với data size 0, file mở được |
| TC-ST-009 | WAV chưa vá header | mô phỏng crash | File vẫn phát được, khôi phục vá lại đúng |
| TC-ST-010 | Tên cuộc họp tiếng Việt có dấu | "Họp kế hoạch quý — nhóm Kỹ thuật" | Lưu và đọc lại đúng nguyên văn, không lỗi mã hoá |

### Bảo mật (FR-17, NFR-04, NFR-06)

| ID | Tiêu đề | Dữ liệu | Kết quả mong đợi |
|---|---|---|---|
| TC-SEC-001 | Key không lọt vào renderer | ghi âm bình thường | Không có API tra key nào lộ ra `window.api`; grep renderer bundle không thấy key |
| TC-SEC-002 | Key không nằm plaintext trên đĩa | lưu key rồi đọc file | `secrets.json` chứa base64 ciphertext, `encrypted: true` |
| TC-SEC-003 | Không có kho khoá OS | mock `isEncryptionAvailable()` = false | Báo cho người dùng, `encrypted: false`, **không** âm thầm ghi |
| TC-SEC-004 | Kho khoá đổi, không giải mã được | ciphertext từ máy khác | Trả `null`, dẫn người dùng nhập lại, không crash |
| TC-SEC-005 | CSP chặn domain lạ | renderer fetch tới example.com | Bị chặn, có log vi phạm CSP |
| TC-SEC-006 | Key không xuất hiện trong log | bật log đầy đủ, gây lỗi ASR | Không dòng log nào chứa key |
| TC-SEC-007 | File secrets có quyền hạn chế | kiểm tra chmod trên Linux/macOS | `0600` |

### Luồng nghiệp vụ cốt lõi — E2E

| ID | Tiêu đề | Kết quả mong đợi |
|---|---|---|
| TC-E2E-001 | Ghi → dừng → transcript hiện ở trang Nhắc lại | Số segment ở trang chi tiết **khớp** số đã hiện lúc ghi |
| TC-E2E-002 | Ghi → dừng → cuộc họp xuất hiện ở Lịch sử | Có bản ghi, đúng tiêu đề và thời lượng |
| TC-E2E-003 | Sinh tóm tắt | Trạng thái đi `stopped → summarizing → done`, tóm tắt hiển thị |
| TC-E2E-004 | Sinh tóm tắt khi transcript rỗng | Báo "chưa có nội dung để tóm tắt", **không** gọi LLM |
| TC-E2E-005 | Đổi tên người nói | Tên mới áp cho mọi segment của người đó, còn sau khi khởi động lại app |
| TC-E2E-006 | Đổi ngôn ngữ giữa lúc ghi | Nhãn UI đổi, transcript và màu người nói không đổi |
| TC-E2E-007 | Khôi phục sau crash | Giết process khi đang ghi, mở lại → hỏi khôi phục → transcript còn nguyên |
| TC-E2E-008 | Copy Markdown | Clipboard chứa đúng tiêu đề, tóm tắt, transcript theo người nói |
| TC-E2E-009 | Bấm Bắt đầu hai lần thật nhanh | Chỉ tạo một cuộc họp (bảng 2.4, R5) |
| TC-E2E-010 | Bấm Dừng khi chưa có segment nào | Kết thúc sạch, xử lý theo quyết định Q2 |

TC-E2E-001 chính là test case mà nếu v1 có, lỗi đứt gãy persistence đã lộ ra
ngay ngày đầu.

### Checklist chạy tay theo nền tảng

Không tự động hoá được vì cần thiết bị âm thanh và hộp thoại quyền của OS.

| Hạng mục | Win | macOS | Linux |
|---|---|---|---|
| Xin quyền mic lần đầu, hộp thoại hiện đúng | ☐ | ☐ | ☐ |
| Từ chối quyền → thông báo đúng, không crash | ☐ | ☐ | ☐ |
| Thu âm hệ thống | ☐ loopback | ☐ báo cần BlackHole | ☐ nguồn .monitor |
| Rút micro USB giữa lúc ghi | ☐ | ☐ | ☐ |
| Máy ngủ rồi thức giữa lúc ghi | ☐ | ☐ | ☐ |
| Key lưu vào đúng kho khoá OS | ☐ DPAPI | ☐ Keychain | ☐ libsecret |
| Gói cài đặt chạy được trên máy sạch | ☐ nsis | ☐ dmg | ☐ AppImage |

## 3.4 Kịch bản thăm dò

Chạy theo phiên 90 phút, sau khi bộ tự động đã xanh:

1. *"Ngắt mạng ở nhiều thời điểm khác nhau trong cuộc họp, tìm chỗ mất dữ
   liệu hoặc trạng thái treo."*
2. *"Thao tác nhanh và chồng chéo: bấm nút hai lần, chuyển trang lúc đang
   ghi, mở Cài đặt giữa chừng, đổi ngôn ngữ liên tục."*
3. *"Dữ liệu biên: cuộc họp 3 tiếng, cuộc họp 5 giây, im lặng hoàn toàn, tên
   người nói dài 200 ký tự tiếng Việt."*

---

# PHẦN 4 — LỘ TRÌNH CODE

Mỗi phase: **viết test trước, để nó đỏ, rồi mới viết code cho nó xanh.**
Không sang phase sau khi phase trước còn test đỏ.

### Phase 0 — Hạ tầng (2 ngày)

Không có logic nghiệp vụ nào, nhưng mọi phase sau phụ thuộc vào đây.

1. Cài Vitest, Playwright-electron, ESLint, `tsc --noEmit`.
2. Nâng Electron, thêm `ws` + `@types/ws`, bỏ `electron-store`.
3. **Fake Soniox server** với đầy đủ công tắc kịch bản ở mục 3.1.
4. Bộ dữ liệu test: file WAV 16 kHz mẫu, kịch bản token JSON, transcript tiếng Việt có dấu.
5. CI chạy: typecheck → lint → unit → tích hợp.

*Ra khỏi phase khi:* CI xanh trên một test giả, fake server tự test được chính nó.

### Phase 1 — Lưu trữ và bí mật (2 ngày)

Làm trước vì không phụ thuộc gì, và là chỗ v1 hỏng nặng nhất.

- Test trước: TC-ST-001…010, TC-SEC-002…004, 007.
- Code: `store.ts`, `secrets.ts`.

*Ra khỏi phase khi:* toàn bộ TC-ST và TC-SEC tầng unit xanh; kill process
giữa lúc ghi 20 lần không lần nào hỏng dữ liệu.

### Phase 2 — Provider Soniox (3 ngày)

- Test trước: TC-SEG-001…010, TC-RC-001…008.
- Code: `asr/soniox.ts` chạy với fake server.
- Cuối phase mới chạy **một** lần với API thật để xác nhận protocol khớp.

*Ra khỏi phase khi:* mọi TC-SEG và TC-RC xanh; một phiên thật 10 phút cho ra
transcript có nhãn người nói đúng.

> **Bổ sung sau v2:** provider thứ hai `asr/whisper.ts` (batch, OpenAI-compatible)
> được thêm sau khi hoàn tất lộ trình — chi tiết ở mục 1.5A, không đổi Phase 2.

### Phase 3 — Điều phối phiên (2 ngày)

- Test trước: audio vào WAV kể cả khi ASR chết (BB-1); segment persist ngay
  khi chốt; nhịp 30 s cập nhật `durationMs`; bảng quyết định 2.4 đủ 5 nhánh;
  bảng chuyển trạng thái 2.2 gồm cả ô "không hợp lệ".
- Code: `session.ts`, `ipc.ts`, `preload.ts`.

*Ra khỏi phase khi:* đẩy PCM vào IPC → đọc lại `segments.jsonl` ra đúng nội
dung. Đây là mắt xích v1 đứt.

### Phase 4 — Thu âm ở renderer (2 ngày)

- Test trước: worklet đổi Float32 → Int16 đúng (kể cả biên -1.0, 0, +1.0,
  giá trị tràn); khối đúng 1600 sample; `stop()` giải phóng hết track.
- Code: `capture.ts`, `pcm-worklet.js`.
- Chạy tay theo checklist 3.3 trên cả ba OS.

*Cạm bẫy:* v1 gọi `stream.getTracks().stop()` ngay sau `mediaRecorder.start()`
nên không thu được gì. Phải có test khẳng định track còn sống trong suốt phiên.

### Phase 5 — Giao diện (4 ngày)

- Test trước: TC-E2E-001…010.
- Code: trang Ghi âm, Nhắc lại, Lịch sử, Cài đặt, i18n.
- Chỉ tự động hoá E2E sau khi bố cục đã chốt; trước đó chạy tay.

### Phase 6 — Tóm tắt và xuất (3 ngày)

Tăng từ 2 lên 3 ngày vì QĐ-03 biến phần này từ một lệnh gọi API thành một
pipeline có chia khối, cache và tiến độ.

- Test trước: TC-SUM-001…020, chạy hoàn toàn với LLM giả.
- Code: `summarizer.ts` (map-reduce, cache, ước lượng), xuất Markdown.
- Cuối phase chạy **một** cuộc họp thật dài 2 tiếng để đối chiếu ước lượng
  token với số token thật mà API báo về.
- **Bỏ hẳn mock summary trá hình của v1** — nó trả về nội dung giả trông như
  thật khi thiếu key. Thiếu key thì báo thiếu key.

### Phase 7 — Cứng hoá và phát hành (3 ngày)

- Kịch bản thăm dò mục 3.4.
- Đo NFR-01, NFR-03 (ghi liên tục 3 giờ).
- Đóng gói ba nền tảng, cài trên máy sạch.
- Rà lại README theo bảng "Where your data goes".

## 4.1 Tiêu chí vào / ra của đợt test hệ thống

**Vào:** build cài được trên cả ba OS; smoke test pass; đặc tả đã chốt
(QĐ-01…QĐ-06, không còn câu hỏi mở); fake server và dữ liệu test sẵn sàng;
bộ test case đã review.

**Ra:** 100% test case ưu tiên Cao đã chạy; không còn bug Nghiêm trọng/Cao ở
trạng thái mở; NFR-04, NFR-05, NFR-06 đạt tuyệt đối (không thương lượng);
checklist tay hoàn tất trên cả ba OS; bug hoãn được ghi nhận và chấp thuận
bằng văn bản.

**Smoke test 15 phút mỗi build:**

- [ ] App khởi động, không lỗi JS ở console
- [ ] Cài được API key, Cài đặt báo đã lưu
- [ ] Ghi 30 giây → thấy text tạm rồi text chốt
- [ ] Dừng → cuộc họp xuất hiện ở Lịch sử với đúng số segment
- [ ] Mở lại cuộc họp → transcript hiện đầy đủ
- [ ] Sinh được tóm tắt

Smoke fail thì trả build ngay, đừng test tiếp.

## 4.2 Bộ regression

Đưa vào theo tiêu chí: luồng cốt lõi mất dữ liệu, chỗ từng có bug thật, điểm
tích hợp giữa hai module.

| Test case | Lý do vào bộ |
|---|---|
| TC-E2E-001 | Chính là bug đứt persistence của v1 |
| TC-E2E-007 | Mất dữ liệu người dùng |
| TC-RC-005 | Bug reconnect vô hạn của v1 |
| TC-ST-005 | Hỏng dữ liệu |
| TC-SEC-001, 002 | Lộ khoá |
| TC-SEG-008 | Nhân đôi nội dung |
| TC-Q1-001, 002 | Mất bản ghi âm của người dùng — hậu quả nặng nhất có thể xảy ra |
| TC-Q2-002 | Xoá nhầm bản ghi âm không transcribe được; hai quyết định QĐ-01/QĐ-02 dễ va nhau khi refactor |
| TC-REN-004 | Cache mang tên cũ — sai âm thầm, không có dấu hiệu trên giao diện, mắt người rất dễ bỏ qua |
| Phase 4: track còn sống suốt phiên | Bug thu âm chết của v1 |

## 4.3 Rủi ro

| Rủi ro | Dấu hiệu sớm | Giảm thiểu |
|---|---|---|
| Protocol Soniox lệch so với tài liệu | Fake server pass nhưng API thật fail | Chạy thật ở cuối Phase 2, đừng để tới cuối dự án |
| Thu âm hệ thống macOS không xong được | Phase 4 kéo dài | Đã nằm ngoài phạm vi; UI báo rõ, không hứa |
| Hạn mức Soniox cạn giữa đợt test | Lỗi 402 khi test | Dùng fake server cho hầu hết test; đặt ngân sách cảnh báo |
| E2E giòn vì UI còn đổi | Test đỏ ngẫu nhiên | Chỉ tự động hoá E2E sau khi bố cục chốt ở cuối Phase 5 |
| Không dựng được audio đầu vào cho E2E | Playwright không giả lập được mic | Dùng cờ Chromium `--use-file-for-fake-audio-capture` |

**Tổng: 21 ngày công.** Phase 0–3 (10 ngày) là phần bắt buộc phải đúng; nếu
lịch bị bóp, cắt phạm vi ở Phase 5–6 chứ không cắt Phase 0–3.
