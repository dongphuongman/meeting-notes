// Chuẩn hoá và giới hạn độ dài tên (QĐ-06). Là NGUỒN DUY NHẤT của hai con số
// 200/50 (và 30/10 của nhãn) — ipc-contract lấy từ đây, UI lấy qua app:limits (FR-49), không hardcode.
//
// Thứ tự xử lý BẮT BUỘC (mỗi bước chặn một cái bẫy tiếng Việt/dán clipboard):
//   NFC → bỏ ký tự điều khiển → gộp khoảng trắng → cắt hai đầu → RỒI MỚI đếm.
// Đếm theo ký tự người dùng nhìn thấy (grapheme), không phải byte, không phải
// UTF-16 code unit (FR-45): "Nguyễn" = 6 ký tự dù 9 byte; emoji ghép = 1 ký tự.

export const MEETING_TITLE_MAX = 200;
export const SPEAKER_NAME_MAX = 50;
export const TAG_MAX = 30;
export const TAGS_PER_MEETING_MAX = 10;

// ID an toàn để dựng đường dẫn (meetingId) và làm khoá (speakerId). CHỈ chữ/số/
// `_`/`-`, tối đa 64 ký tự. Loại mọi ký tự dựng path traversal được: `/`, `\`,
// `.` (nên chặn `..`), `:`, NUL. randomUUID() luôn khớp (hex + `-`).
// Đây là chốt an ninh: id do renderer gửi lên, KHÔNG được tin là hợp lệ sẵn.
const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Id có an toàn để ghép vào đường dẫn / dùng làm khoá không? (S1/S4) */
export function isSafeId(id: unknown): id is string {
  return typeof id === 'string' && SAFE_ID_RE.test(id);
}

// Đếm cụm grapheme để emoji ghép (ZWJ) tính là 1, và để nhất quán mọi nền tảng.
const graphemeSegmenter = new Intl.Segmenter('und', { granularity: 'grapheme' });

// Ký tự điều khiển C0 (0x00–0x1F) và C1 (0x7F–0x9F). Dựng lớp ký tự từ mã để
// không phụ thuộc escape \u trong nguồn.
const cc = String.fromCharCode;
const CONTROL_RE = new RegExp('[' + cc(0) + '-' + cc(0x1f) + cc(0x7f) + '-' + cc(0x9f) + ']', 'g');

export interface NormalizedName {
  value: string;
  length: number;
}

/** Chuẩn hoá tên theo đúng thứ tự QĐ-06, trả chuỗi sạch + số ký tự nhìn thấy. */
export function normalizeName(raw: string): NormalizedName {
  const value = raw
    .normalize('NFC') // FR-46: chuẩn hoá trước khi đếm (NFC ≡ NFD)
    .replace(CONTROL_RE, ' ') // FR-47: ký tự điều khiển → dấu cách
    .replace(/\s+/g, ' ') // gộp mọi khoảng trắng liên tiếp thành một
    .trim(); // cắt hai đầu
  let length = 0;
  for (const _ of graphemeSegmenter.segment(value)) length++;
  return { value, length };
}

export type ValidationResult =
  | { ok: true; value: string; length: number }
  | { ok: false; reason: 'empty'; message: string }
  | { ok: false; reason: 'too_long'; length: number; max: number; message: string };

function validateName(raw: string, max: number, fieldLabel: string): ValidationResult {
  const { value, length } = normalizeName(raw);
  if (value === '') {
    return { ok: false, reason: 'empty', message: `Tên ${fieldLabel} không được để trống.` };
  }
  if (length > max) {
    // FR-48: từ chối KÈM số ký tự hiện tại, KHÔNG tự cắt (đổi dữ liệu người dùng).
    return {
      ok: false,
      reason: 'too_long',
      length,
      max,
      message: `Tên ${fieldLabel} tối đa ${max} ký tự. Hiện tại ${length}.`,
    };
  }
  return { ok: true, value, length };
}

export function validateMeetingTitle(raw: string): ValidationResult {
  return validateName(raw, MEETING_TITLE_MAX, 'cuộc họp');
}

export function validateSpeakerName(raw: string): ValidationResult {
  return validateName(raw, SPEAKER_NAME_MAX, 'người nói');
}
