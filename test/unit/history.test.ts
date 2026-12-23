import { describe, it, expect } from 'vitest';
import {
  collectTags,
  numberOrZero,
  tagKey,
  tagsOf,
  viewMeetings,
  type HistoryItem,
} from '../../src/lib/history.js';

// DON-7 V2: lọc theo nhãn, thứ tự ghim, sắp xếp ở trang Lịch sử.
// Tiền tố SRS- để không trùng NFR của tài liệu gốc.

const m = (id: string, extra: Partial<HistoryItem> = {}): HistoryItem => ({
  id,
  title: id,
  createdAt: 1000,
  durationMs: 1000,
  ...extra,
});
const ids = (list: HistoryItem[]): string[] => list.map((x) => x.id);
const view = (list: HistoryItem[], o: Partial<Parameters<typeof viewMeetings>[1]> = {}) =>
  ids(viewMeetings(list, { query: '', tag: null, sort: 'newest', ...o }));

describe('nhãn', () => {
  it('SRS-02: khóa gộp không phân biệt hoa thường và NFC/NFD nhưng giữ dấu', () => {
    expect(tagKey('Họp')).toBe(tagKey('họp'));
    expect(tagKey('Họp'.normalize('NFD'))).toBe(tagKey('HỌP'));
    expect(tagKey('Họp')).not.toBe(tagKey('Hop'));
  });

  it('SRS-02: nhãn gộp hiện theo cách viết trong cuộc họp mới nhất', () => {
    const list = [
      m('old', { createdAt: 1, tags: ['họp'] }),
      m('new', { createdAt: 3, tags: ['HỌP'] }),
      m('mid', { createdAt: 2, tags: ['Họp'] }),
    ];
    expect(collectTags(list)).toEqual([{ key: 'họp', label: 'HỌP' }]);
  });

  it('SRS-02: thứ tự theo bảng chữ cái tiếng Việt, không phụ thuộc thứ tự đầu vào', () => {
    const list = [m('a', { tags: ['Em', 'Đội', 'Dự án'] }), m('b', { tags: ['An', 'Ấn', 'Ăn'] })];
    const want = ['An', 'Ăn', 'Ấn', 'Dự án', 'Đội', 'Em'];
    expect(collectTags(list).map((x) => x.label)).toEqual(want);
    expect(collectTags([...list].reverse()).map((x) => x.label)).toEqual(want);
  });

  it('SRS-02: lọc một nhãn, kết hợp từ khoá (tiêu đề, bỏ dấu)', () => {
    const list = [
      m('1', { title: 'Họp giao ban', tags: ['Nội bộ'] }),
      m('2', { title: 'Đặt lịch', tags: ['nội bộ'] }),
      m('3', { title: 'Họp khách', tags: ['Khách'] }),
    ];
    expect(view(list, { tag: tagKey('Nội bộ') })).toEqual(['1', '2']);
    expect(view(list, { tag: tagKey('Nội bộ'), query: 'hop' })).toEqual(['1']);
    expect(view(list, { tag: tagKey('Khách'), query: 'dat' })).toEqual([]);
    expect(view(list, { query: 'noi bo' })).toEqual([]);
  });
});

describe('thứ tự', () => {
  const list = [
    m('a', { createdAt: 1, durationMs: 50 }),
    m('b', { createdAt: 3, durationMs: 10 }),
    m('p1', { createdAt: 2, durationMs: 30, pinned: true }),
    m('p2', { createdAt: 4, durationMs: 20, pinned: true }),
  ];

  it('SRS-03: ghim đứng đầu ở cả 3 cách sắp xếp', () => {
    expect(view(list, { sort: 'newest' })).toEqual(['p2', 'p1', 'b', 'a']);
    expect(view(list, { sort: 'oldest' })).toEqual(['p1', 'p2', 'a', 'b']);
    expect(view(list, { sort: 'longest' })).toEqual(['p1', 'p2', 'a', 'b']);
  });

  it('SRS-03: lọc trước ghim sau — cuộc ghim không khớp thì ẩn', () => {
    expect(view(list, { query: 'a' })).toEqual(['a']);
    const tagged = [m('x', { tags: ['t'] }), m('y', { pinned: true })];
    expect(view(tagged, { tag: 't' })).toEqual(['x']);
  });

  it('SRS-04: mới nhất, cũ nhất, dài nhất', () => {
    const l = [list[0]!, list[1]!, m('c', { createdAt: 2, durationMs: 99 })];
    expect(view(l, { sort: 'newest' })).toEqual(['b', 'c', 'a']);
    expect(view(l, { sort: 'oldest' })).toEqual(['a', 'c', 'b']);
    expect(view(l, { sort: 'longest' })).toEqual(['c', 'a', 'b']);
  });

  it('SRS-04: bằng nhau thì cuộc mới hơn trước, rồi theo id', () => {
    const l = [m('z', { createdAt: 1 }), m('y', { createdAt: 2 }), m('x', { createdAt: 2 })];
    expect(view(l, { sort: 'longest' })).toEqual(['x', 'y', 'z']);
    expect(view([...l].reverse(), { sort: 'longest' })).toEqual(['x', 'y', 'z']);
    expect(view(l, { sort: 'newest' })).toEqual(['x', 'y', 'z']);
    expect(view(l, { sort: 'oldest' })).toEqual(['z', 'x', 'y']);
  });

  it('SRS-04: không sửa mảng đầu vào', () => {
    const input = [m('a', { createdAt: 1, tags: ['t'] }), m('b', { createdAt: 2, pinned: true })];
    const copy = structuredClone(input);
    viewMeetings(input, { query: '', tag: null, sort: 'oldest' });
    collectTags(input);
    expect(input).toEqual(copy);
  });
});

describe('dữ liệu cũ', () => {
  it('SRS-NFR-01: thiếu trường hoặc tags sai kiểu vẫn hiện, thiếu số coi là 0', () => {
    const legacy = { id: 'old', title: 'cũ' } as HistoryItem;
    const broken = { id: 'bad', title: 'hỏng', tags: 'abc' } as unknown as HistoryItem;
    const list = [legacy, broken, m('n', { createdAt: 5, durationMs: 5 })];
    expect(view(list, { sort: 'newest' })).toEqual(['n', 'bad', 'old']);
    expect(view(list, { sort: 'oldest' })).toEqual(['bad', 'old', 'n']);
    expect(view(list, { sort: 'longest' })).toEqual(['n', 'bad', 'old']);
    expect(collectTags(list)).toEqual([]);
    expect(tagsOf(broken)).toEqual([]);
    expect(numberOrZero(undefined)).toBe(0);
    expect(numberOrZero(NaN)).toBe(0);
  });

  it('SRS-NFR-01: bỏ phần tử nhãn không phải chuỗi, rỗng hoặc trùng khóa trong một cuộc', () => {
    const x = m('x', { tags: [1, '', '  ', 'A', 'a'] as unknown as string[] });
    expect(tagsOf(x)).toEqual(['A']);
  });
});

describe('tốc độ', () => {
  it('SRS-NFR-03: 500 cuộc họp — gộp nhãn + lọc + sắp xếp dưới 100 ms', () => {
    const list = Array.from({ length: 500 }, (_, i) =>
      m(`id-${i}`, {
        title: `Họp dự án số ${i}`,
        createdAt: (i * 7919) % 500,
        durationMs: (i * 104729) % 1000,
        tags: [`Nhãn ${i % 40}`, 'Chung'],
        pinned: i % 10 === 0,
      }),
    );
    const start = performance.now();
    const tags = collectTags(list);
    const out = viewMeetings(list, { query: 'hop du an', tag: tagKey('Chung'), sort: 'longest' });
    const ms = performance.now() - start;
    console.log(`SRS-NFR-03: 500 cuộc họp mất ${ms.toFixed(1)} ms`);
    expect(tags).toHaveLength(41);
    expect(out).toHaveLength(500);
    expect(ms).toBeLessThan(100);
  });
});
