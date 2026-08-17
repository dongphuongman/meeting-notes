import { describe, it, expect } from 'vitest';
import { buildMarkdown } from '../../src/lib/markdown.js';
import type { Meeting, Segment } from '../../electron/main/store.js';

// Phase 6 — xuất Markdown (FR-14). Copy đúng tiêu đề, tóm tắt, transcript theo
// tên người nói (TC-E2E-008). Hàm thuần, test nhanh.

const meeting = (over: Partial<Meeting> = {}): Meeting => ({
  id: 'm1', title: 'Họp kế hoạch', status: 'done', createdAt: 1, durationMs: 1,
  droppedAudioMs: 0, speakerNames: { '1': 'Anh Tuấn' }, ...over,
});
const segs: Segment[] = [
  { speakerId: '1', text: 'Xin chào', startMs: 0, endMs: 1 },
  { speakerId: '2', text: 'Vâng', startMs: 1, endMs: 2 },
];

describe('buildMarkdown', () => {
  it('có tiêu đề, tóm tắt và transcript theo tên hiển thị', () => {
    const md = buildMarkdown(meeting({ summary: 'Đây là tóm tắt.' }), segs);
    expect(md).toContain('# Họp kế hoạch');
    expect(md).toContain('Đây là tóm tắt.');
    expect(md).toContain('**Anh Tuấn:** Xin chào'); // tên đã đổi
    expect(md).toContain('**Người nói 2:** Vâng'); // chưa đổi → mặc định
  });

  it('không có tóm tắt thì bỏ qua phần tóm tắt, vẫn có transcript', () => {
    const md = buildMarkdown(meeting({ summary: null }), segs);
    expect(md).toContain('# Họp kế hoạch');
    expect(md).toContain('**Anh Tuấn:** Xin chào');
    expect(md).not.toContain('undefined');
  });
});
