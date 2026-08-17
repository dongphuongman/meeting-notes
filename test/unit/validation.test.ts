import { describe, it, expect } from 'vitest';
import {
  validateMeetingTitle,
  validateSpeakerName,
  normalizeName,
  MEETING_TITLE_MAX,
  SPEAKER_NAME_MAX,
} from '../../electron/main/validation.js';

// Phase 5 (QĐ-06) — giới hạn độ dài tên. Bộ TC-LEN chạy ở tầng unit, rất nhanh,
// phủ dày. Thứ tự xử lý bắt buộc: NFC → bỏ ký tự điều khiển → gộp khoảng trắng →
// cắt hai đầu → RỒI MỚI đếm theo ký tự người dùng nhìn thấy (không phải byte).
// Ký tự điều khiển dựng bằng String.fromCharCode để không lệ thuộc escape.

const NUL = String.fromCharCode(0);
const TAB = String.fromCharCode(9);
const LF = String.fromCharCode(10);

type Result = ReturnType<typeof validateMeetingTitle>;
const ok = (r: Result): r is { ok: true; value: string; length: number } => r.ok;

describe('giới hạn tên cuộc họp (200)', () => {
  it('TC-LEN-001: 199 ký tự ASCII → chấp nhận', () => {
    expect(validateMeetingTitle('a'.repeat(199)).ok).toBe(true);
  });
  it('TC-LEN-002: đúng 200 → chấp nhận', () => {
    expect(validateMeetingTitle('a'.repeat(200)).ok).toBe(true);
  });
  it('TC-LEN-003: 201 → từ chối, thông báo nêu "tối đa 200 ký tự. Hiện tại 201."', () => {
    const r = validateMeetingTitle('a'.repeat(201));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('too_long');
      expect(r.message).toContain('tối đa 200 ký tự. Hiện tại 201.');
    }
  });
});

describe('giới hạn tên người nói (50)', () => {
  it('TC-LEN-004: 49 và 50 chấp nhận, 51 từ chối', () => {
    expect(validateSpeakerName('n'.repeat(49)).ok).toBe(true);
    expect(validateSpeakerName('n'.repeat(50)).ok).toBe(true);
    expect(validateSpeakerName('n'.repeat(51)).ok).toBe(false);
  });
});

describe('đếm ký tự tiếng Việt — NFC vs NFD (cái bẫy đắt nhất)', () => {
  it('TC-LEN-005: 200 "ế" dạng NFC → chấp nhận', () => {
    const r = validateMeetingTitle('ế'.repeat(200).normalize('NFC'));
    expect(r.ok).toBe(true);
    if (ok(r)) expect(r.length).toBe(200);
  });
  it('TC-LEN-006: 200 "ế" dạng NFD → chấp nhận (cùng kết quả với NFC)', () => {
    const r = validateMeetingTitle('ế'.repeat(200).normalize('NFD'));
    expect(r.ok).toBe(true);
    if (ok(r)) expect(r.length).toBe(200);
  });
  it('TC-LEN-007: NFC và NFD cho cùng chuỗi lưu xuống đĩa (giống hệt nhau)', () => {
    const nfc = normalizeName('Nguyễn'.normalize('NFC'));
    const nfd = normalizeName('Nguyễn'.normalize('NFD'));
    expect(nfc.value).toBe(nfd.value);
  });
});

describe('ký tự đặc biệt và khoảng trắng', () => {
  it('TC-LEN-008: emoji đếm là 1 ký tự', () => {
    const r = validateMeetingTitle('Họp nhóm 🚀');
    expect(r.ok).toBe(true);
    if (ok(r)) expect(r.length).toBe([...'Họp nhóm '].length + 1);
  });
  it('TC-LEN-009: xuống dòng bị gộp thành dấu cách', () => {
    expect(normalizeName('Họp' + LF + 'quý 3').value).toBe('Họp quý 3');
  });
  it('TC-LEN-010: tab và khoảng trắng liên tiếp gộp thành một', () => {
    expect(normalizeName('Họp' + TAB + TAB + '  quý').value).toBe('Họp quý');
  });
  it('TC-LEN-011: ký tự điều khiển bị thay bằng dấu cách, không lưu nguyên', () => {
    const out = normalizeName('Họp' + NUL + 'quý').value;
    expect(out).toBe('Họp quý');
    expect(out.includes(NUL)).toBe(false);
  });
});

describe('biên rỗng / một ký tự', () => {
  it('TC-LEN-012: rỗng → từ chối', () => {
    const r = validateMeetingTitle('');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('empty');
  });
  it('TC-LEN-013: 1 ký tự → chấp nhận', () => {
    expect(validateMeetingTitle('A').ok).toBe(true);
  });
  it('TC-LEN-014: chỉ khoảng trắng → từ chối như rỗng', () => {
    const r = validateSpeakerName('   ');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('empty');
  });
});

describe('từ chối chứ không tự cắt (FR-48)', () => {
  it('TC-LEN-015: 10.000 ký tự dán vào → từ chối gọn, không treo', () => {
    const r = validateMeetingTitle('x'.repeat(10_000));
    expect(r.ok).toBe(false);
    if (!r.ok && r.reason === 'too_long') {
      expect(r.length).toBe(10_000);
      expect(r.max).toBe(200);
    }
  });
  it('TC-REN-006/007: tên người nói rỗng/toàn khoảng trắng → thông báo đúng', () => {
    for (const bad of ['', '   ']) {
      const r = validateSpeakerName(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).toBe('Tên người nói không được để trống.');
    }
  });
  it('TC-REN-008: cắt khoảng trắng thừa "  Anh Tuấn  " → "Anh Tuấn"', () => {
    const r = validateSpeakerName('  Anh Tuấn  ');
    expect(ok(r) && r.value).toBe('Anh Tuấn');
  });
  it('TC-REN-009: tên tiếng Việt có dấu giữ nguyên văn', () => {
    const r = validateSpeakerName('Nguyễn Thị Hồng Ánh');
    expect(ok(r) && r.value).toBe('Nguyễn Thị Hồng Ánh');
  });
});

describe('TC-LEN-016: hằng số giới hạn khớp giữa UI và backend', () => {
  it('MEETING_TITLE_MAX = 200, SPEAKER_NAME_MAX = 50', () => {
    expect(MEETING_TITLE_MAX).toBe(200);
    expect(SPEAKER_NAME_MAX).toBe(50);
  });
});
