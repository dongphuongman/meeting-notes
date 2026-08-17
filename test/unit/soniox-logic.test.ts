import { describe, it, expect } from 'vitest';
import { backoffDelayMs, classifyError } from '../../electron/main/asr/soniox.js';

// Phase 2 — các hàm thuần dùng cho reconnect và phân loại lỗi.

describe('backoff luỹ thừa (FR-09, TC-RC-002/003)', () => {
  it('base 1000 → 1, 2, 4, 8, 16 s', () => {
    expect([1, 2, 3, 4, 5].map((n) => backoffDelayMs(n))).toEqual([1000, 2000, 4000, 8000, 16000]);
  });

  it('base tuỳ chỉnh vẫn giữ tỉ lệ 2^(n-1)', () => {
    expect([1, 2, 3, 4].map((n) => backoffDelayMs(n, 10))).toEqual([10, 20, 40, 80]);
  });
});

describe('phân loại lỗi theo error_type — bảng 2.5 (KHÔNG theo error_message)', () => {
  it('unauthenticated: không phục hồi (fatal)', () => {
    expect(classifyError('unauthenticated').recoverable).toBe(false);
    expect(classifyError('unauthenticated').kind).toBe('fatal');
  });

  it('họ *_budget_exhausted: không phục hồi', () => {
    expect(classifyError('api_key_budget_exhausted').recoverable).toBe(false);
    expect(classifyError('account_budget_exhausted').recoverable).toBe(false);
  });

  it('limit_exceeded: phục hồi, chờ lâu hơn', () => {
    const c = classifyError('limit_exceeded');
    expect(c.recoverable).toBe(true);
    expect(c.kind).toBe('retry_long');
  });

  it('service_unavailable / internal_error / request_timeout: phục hồi thường', () => {
    for (const t of ['service_unavailable', 'internal_error', 'request_timeout']) {
      expect(classifyError(t)).toMatchObject({ recoverable: true, kind: 'retry' });
    }
  });

  it('max_duration_reached: phục hồi bằng cách xoay phiên mới', () => {
    expect(classifyError('max_duration_reached')).toMatchObject({ recoverable: true, kind: 'rotate' });
  });

  it('error_type lạ: mặc định fatal (an toàn, tránh reconnect vô hạn)', () => {
    expect(classifyError('cai_gi_do_la').recoverable).toBe(false);
  });
});
