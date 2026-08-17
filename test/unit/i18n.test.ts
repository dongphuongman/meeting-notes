import { describe, it, expect } from 'vitest';
import { t, messages, LANGS } from '../../src/i18n/index.js';

// Phase 5 — i18n Việt/Anh (FR-18). Catalog thuần + t() (không thêm thư viện).
// Đổi ngôn ngữ chỉ đổi NHÃN UI, không đụng transcript/màu người nói (TC-E2E-006).

describe('t()', () => {
  it('trả đúng chuỗi theo ngôn ngữ', () => {
    expect(t('vi', 'action.stop')).toBe('Dừng');
    expect(t('en', 'action.stop')).toBe('Stop');
  });

  it('nội suy tham số {n}', () => {
    expect(t('vi', 'history.count', { n: 3 })).toBe('3 cuộc họp');
    expect(t('en', 'history.count', { n: 3 })).toBe('3 meetings');
  });

  it('thiếu key ở en thì lùi về vi, thiếu hẳn thì trả chính key', () => {
    // Giả lập thiếu bằng key không tồn tại.
    expect(t('en', 'khong.ton.tai')).toBe('khong.ton.tai');
  });
});

describe('catalog đầy đủ', () => {
  it('vi và en có CÙNG tập key (không thiếu bản dịch)', () => {
    const viKeys = Object.keys(messages.vi).sort();
    const enKeys = Object.keys(messages.en).sort();
    expect(enKeys).toEqual(viKeys);
  });

  it('không chuỗi nào rỗng', () => {
    for (const lang of LANGS) {
      for (const [key, val] of Object.entries(messages[lang])) {
        expect(val, `${lang}.${key}`).not.toBe('');
      }
    }
  });
});
