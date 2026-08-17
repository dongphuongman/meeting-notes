import { describe, it, expect } from 'vitest';
import { Segmenter } from '../../electron/main/asr/soniox.js';
import type { Segment } from '../../electron/main/asr/types.js';

// Phase 2 — gom token → segment (FR-07). Logic thuần, không socket, để phủ
// chính xác TC-SEG-001…010 (kể cả BB-2 phát một lần, BB-5 baseMs cộng dồn).

interface Partial {
  text: string;
  speakerId: string;
}

function harness() {
  const segments: Segment[] = [];
  const partials: Partial[] = [];
  const seg = new Segmenter({
    onSegment: (s) => segments.push(s),
    onPartial: (text, speakerId) => partials.push({ text, speakerId }),
  });
  return { seg, segments, partials };
}

const f = (text: string, speaker: string | undefined, start: number, end: number) => ({
  text,
  is_final: true,
  ...(speaker === undefined ? {} : { speaker }),
  start_ms: start,
  end_ms: end,
});

describe('gom token final thành segment (FR-07)', () => {
  it('TC-SEG-001: 5 token cùng speaker → chưa phát gì; flush mới ra 1 segment', () => {
    const { seg, segments } = harness();
    seg.push([
      f('a', '1', 0, 100),
      f('b', '1', 100, 200),
      f('c', '1', 200, 300),
      f('d', '1', 300, 400),
      f('e', '1', 400, 500),
    ]);
    expect(segments).toHaveLength(0); // nhóm cuối luôn giữ lại
    seg.flush();
    expect(segments).toHaveLength(1);
    expect(segments[0]!.text).toBe('abcde');
    expect(segments[0]!.speakerId).toBe('1');
  });

  it('TC-SEG-002: đổi speaker giữa chừng → phát 1 segment của "1", giữ nhóm "2"', () => {
    const { seg, segments } = harness();
    seg.push([f('x', '1', 0, 100), f('y', '1', 100, 200), f('z', '1', 200, 300)]);
    seg.push([f('p', '2', 300, 400), f('q', '2', 400, 500)]);
    expect(segments).toHaveLength(1);
    expect(segments[0]!.speakerId).toBe('1');
    expect(segments[0]!.text).toBe('xyz');
    seg.flush();
    expect(segments).toHaveLength(2);
    expect(segments[1]!.speakerId).toBe('2');
    expect(segments[1]!.text).toBe('pq');
  });

  it('TC-SEG-003: token đầu tiên đã là speaker "2" → không cắt', () => {
    const { seg, segments } = harness();
    seg.push([f('chào', '2', 0, 200)]);
    expect(segments).toHaveLength(0); // chưa có nhóm trước nên không cắt
    seg.flush();
    expect(segments[0]!.speakerId).toBe('2');
  });

  it('TC-SEG-004: finished flush nốt token còn lại thành 1 segment', () => {
    const { seg, segments } = harness();
    seg.push([f('còn', '1', 0, 100), f(' lại', '1', 100, 200)]);
    expect(segments).toHaveLength(0);
    seg.flush(); // đại diện cho {finished:true}
    expect(segments).toHaveLength(1);
    expect(segments[0]!.text).toBe('còn lại');
  });

  it('TC-SEG-005: token final rỗng text → bỏ qua, không tạo segment rỗng', () => {
    const { seg, segments } = harness();
    seg.push([f('', '1', 0, 50), f('thật', '1', 50, 200)]);
    seg.flush();
    expect(segments).toHaveLength(1);
    expect(segments[0]!.text).toBe('thật'); // không có phần rỗng
  });

  it('TC-SEG-006: token thiếu speaker → mặc định "1", không văng lỗi', () => {
    const { seg, segments } = harness();
    seg.push([f('ừm', undefined, 0, 200)]);
    seg.flush();
    expect(segments[0]!.speakerId).toBe('1');
  });

  it('TC-SEG-007: chỉ non-final → không segment nào, chỉ partial', () => {
    const { seg, segments, partials } = harness();
    seg.push([{ text: 'đang', is_final: false, speaker: '1', start_ms: 0, end_ms: 200 }]);
    seg.push([{ text: 'đang nói', is_final: false, speaker: '1', start_ms: 0, end_ms: 400 }]);
    seg.flush();
    expect(segments).toHaveLength(0);
    expect(partials.at(-1)!.text).toBe('đang nói');
  });

  it('TC-SEG-008: server gửi lại token đã final → không nhân đôi (BB-2)', () => {
    const { seg, segments } = harness();
    seg.push([f('A', '1', 0, 300)]);
    seg.push([f('B', '2', 300, 600)]); // đổi speaker → flush A
    seg.push([f('A', '1', 0, 300)]); // GỬI LẠI token đã final → phải bỏ
    seg.flush();
    expect(segments.map((s) => s.text)).toEqual(['A', 'B']); // không có A thứ hai
  });

  it('TC-SEG-009: 10 token luân phiên → 9 segment sau push, 10 sau flush', () => {
    const { seg, segments } = harness();
    const toks = [];
    for (let i = 0; i < 10; i++) toks.push(f(String(i), i % 2 === 0 ? '1' : '2', i * 100, i * 100 + 100));
    seg.push(toks);
    expect(segments).toHaveLength(9);
    seg.flush();
    expect(segments).toHaveLength(10);
    expect(segments.every((s) => s.text.length === 1)).toBe(true);
  });

  it('TC-SEG-010: sau xoay kết nối, startMs cộng dồn baseMs, không về 0 (BB-5)', () => {
    const { seg, segments } = harness();
    seg.push([f('trước', '1', 58000, 60000)]);
    seg.rotate(); // đóng WS ở ~60 s, nối lại: baseMs += 60000
    seg.push([f('sau', '2', 0, 2000)]); // token mới, raw bắt đầu từ 0
    seg.flush();
    expect(segments).toHaveLength(2);
    expect(segments[0]!.startMs).toBe(58000);
    // Segment stream sau tiếp tục từ ~60000, KHÔNG nhảy về 0.
    expect(segments[1]!.startMs).toBe(60000);
    expect(segments[1]!.endMs).toBe(62000);
  });
});
