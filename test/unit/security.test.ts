import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { CH } from '../../electron/main/ipc-contract.js';

// Phase 7 (NFR-04) — TC-SEC-001: API key KHÔNG lọt ra renderer. Guard cấu trúc:
// mặt tiếp xúc duy nhất của renderer là preload + danh sách kênh IPC; nếu chúng
// không có đường lấy key thì renderer không thể lấy được.

describe('TC-SEC-001 — không có đường lấy API key xuống renderer', () => {
  it('không kênh IPC nào để đọc key thô (chỉ có hasKey trả boolean)', () => {
    const channels = Object.values(CH) as string[];
    for (const c of channels) {
      expect(c).not.toMatch(/get.?key|read.?key/i);
    }
    expect(channels).toContain('secrets:hasKey');
    expect(channels).toContain('secrets:hasSummaryKey');
    expect(channels).not.toContain('secrets:getKey');
    expect(channels).not.toContain('secrets:getSummaryKey');
  });

  it('preload chỉ phơi hasApiKey/hasSummaryApiKey (boolean), KHÔNG có getApiKey/getKey', () => {
    const src = readFileSync('electron/main/preload.ts', 'utf8');
    expect(src).toContain('hasApiKey');
    expect(src).toContain('hasSummaryApiKey');
    // Tuyệt đối không có bất kỳ getter key nào trong API phơi ra window.
    expect(src).not.toMatch(/getApiKey|getSummaryApiKey|getKey\b|readKey/);
  });

  it('secrets.getKey() chỉ được gọi trong main (ipc), không xuất qua preload', () => {
    // ipc.ts được phép gọi getKey (để bắt đầu ghi / tóm tắt) nhưng KHÔNG trả nó đi.
    const ipc = readFileSync('electron/main/ipc.ts', 'utf8');
    // handler hasKey phải quy về boolean, không trả thẳng chuỗi key.
    expect(ipc).toMatch(/secretsHasKey[\s\S]*?!== null/);
    // preload không import getKey.
    const preload = readFileSync('electron/main/preload.ts', 'utf8');
    expect(preload).not.toContain('getKey');
  });
});
