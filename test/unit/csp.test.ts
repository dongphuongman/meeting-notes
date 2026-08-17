import { describe, it, expect } from 'vitest';
import { buildCSP, SONIOX_WSS, LLM_HOSTS } from '../../electron/main/csp.js';

// Phase 5 — CSP chặn connect-src ngoài danh sách (NFR-06, TC-SEC-005). Chuỗi CSP
// tách khỏi index.ts để test được (index.ts phải import electron).

function directive(csp: string, name: string): string {
  const part = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(name + ' '));
  return part ?? '';
}

describe('buildCSP', () => {
  it('prod: connect-src chỉ gồm self + Soniox + LLM, KHÔNG có domain lạ', () => {
    const csp = buildCSP();
    const connect = directive(csp, 'connect-src');
    expect(connect).toContain("'self'");
    expect(connect).toContain(SONIOX_WSS);
    for (const h of LLM_HOSTS) expect(connect).toContain(h);
    expect(connect).not.toContain('example.com');
    expect(connect).not.toContain('*');
    // Không có ws localhost trong prod.
    expect(connect).not.toContain('localhost');
  });

  it('nền tảng an toàn: default-src self, object-src none, base-uri self', () => {
    const csp = buildCSP();
    expect(directive(csp, 'default-src')).toBe("default-src 'self'");
    expect(directive(csp, 'object-src')).toBe("object-src 'none'");
    expect(directive(csp, 'base-uri')).toBe("base-uri 'self'");
    expect(directive(csp, 'frame-src')).toBe("frame-src 'none'");
  });

  it('prod: script-src chỉ self (không unsafe-inline)', () => {
    expect(directive(buildCSP(), 'script-src')).toBe("script-src 'self'");
  });

  it('dev: thêm dev server (http + ws) cho HMR, nhưng vẫn giữ allowlist', () => {
    const csp = buildCSP({ dev: true, devServer: 'http://localhost:5173' });
    const connect = directive(csp, 'connect-src');
    expect(connect).toContain('http://localhost:5173');
    expect(connect).toContain('ws://localhost:5173');
    expect(connect).toContain(SONIOX_WSS); // allowlist vẫn còn
  });

  it('cho phép nối thêm connect-src tường minh (ví dụ endpoint LLM tự chọn)', () => {
    const csp = buildCSP({ connectSrc: ['https://api.example-llm.com'] });
    expect(directive(csp, 'connect-src')).toContain('https://api.example-llm.com');
  });

  it('style-src cho unsafe-inline (Vue chèn style scoped inline), img-src có data:', () => {
    const csp = buildCSP();
    expect(directive(csp, 'style-src')).toContain("'unsafe-inline'");
    expect(directive(csp, 'img-src')).toContain('data:');
  });
});
