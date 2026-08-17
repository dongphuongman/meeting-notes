import { describe, it, expect } from 'vitest';

// "Test giả" của Phase 0: chứng minh chuỗi CI (typecheck → lint → unit → tích
// hợp) chạy xanh trên một test tầm thường. Chưa có logic nghiệp vụ nào.
describe('hạ tầng Phase 0', () => {
  it('bộ chạy test hoạt động', () => {
    expect(1 + 1).toBe(2);
  });

  it('môi trường là Node (main process)', () => {
    expect(typeof process.versions.node).toBe('string');
  });
});
