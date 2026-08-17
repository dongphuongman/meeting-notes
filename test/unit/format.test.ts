import { describe, it, expect } from 'vitest';
import { formatDuration } from '../../src/lib/format.js';

// Phase 5/QĐ-01 — hiển thị phần audio không có transcript (TC-Q1-009).

describe('formatDuration', () => {
  it('TC-Q1-009: 90000 ms → "1 phút 30 giây" (vi)', () => {
    expect(formatDuration(90_000, 'vi')).toBe('1 phút 30 giây');
  });
  it('dưới 1 phút → chỉ giây', () => {
    expect(formatDuration(30_000, 'vi')).toBe('30 giây');
  });
  it('tròn phút → bỏ giây', () => {
    expect(formatDuration(120_000, 'vi')).toBe('2 phút');
  });
  it('tiếng Anh', () => {
    expect(formatDuration(90_000, 'en')).toBe('1 min 30 sec');
    expect(formatDuration(30_000, 'en')).toBe('30 sec');
  });
  it('0 ms → "0 giây"', () => {
    expect(formatDuration(0, 'vi')).toBe('0 giây');
  });
});
