import { describe, it, expect } from 'vitest';
import { filterByTitle, normalizeForSearch } from '../../src/lib/search.js';

// FR-15 (danh sách lịch sử, tìm theo tiêu đề) / FR-46 (NFC/NFD).

const nfd = (s: string) => s.normalize('NFD');
const nfc = (s: string) => s.normalize('NFC');
const items = [{ title: 'Họp giao ban' }, { title: 'Đặt lịch' }, { title: 'Báo cáo (Q1).v2*' }];

describe('normalizeForSearch', () => {
  it('FR-15: bỏ dấu, đ/Đ → d, chữ thường', () => {
    expect(normalizeForSearch('Họp ĐẶT Đường')).toBe('hop dat duong');
  });
  it('FR-46: NFC và NFD cho cùng kết quả', () => {
    expect(normalizeForSearch(nfd('Họp'))).toBe(normalizeForSearch(nfc('Họp')));
  });
});

describe('filterByTitle', () => {
  it('FR-15: hop / HOP khớp "Họp giao ban"', () => {
    expect(filterByTitle(items, 'hop')).toEqual([items[0]]);
    expect(filterByTitle(items, 'HOP')).toEqual([items[0]]);
  });
  it('FR-15: dat khớp "Đặt lịch"; gõ có dấu cũng khớp', () => {
    expect(filterByTitle(items, 'dat')).toEqual([items[1]]);
    expect(filterByTitle(items, 'họp')).toEqual([items[0]]);
  });
  it('FR-46: tiêu đề NFD × từ khoá NFC và ngược lại', () => {
    expect(filterByTitle([{ title: nfd('Họp giao ban') }], nfc('họp'))).toHaveLength(1);
    expect(filterByTitle([{ title: nfc('Họp giao ban') }], nfd('họp'))).toHaveLength(1);
    expect(filterByTitle([{ title: nfd('Đặt lịch') }], nfd('đặt'))).toHaveLength(1);
  });
  it('FR-15: từ khoá rỗng/khoảng trắng trả tất cả; trim hai đầu', () => {
    expect(filterByTitle(items, '')).toEqual(items);
    expect(filterByTitle(items, '   ')).toEqual(items);
    expect(filterByTitle(items, '  hop  ')).toEqual([items[0]]);
  });
  it('FR-15: khớp chuỗi con; ký tự đặc biệt là chữ thường', () => {
    expect(filterByTitle(items, 'ban')).toEqual([items[0]]);
    expect(filterByTitle(items, '(q1)')).toEqual([items[2]]);
    expect(filterByTitle(items, '.')).toEqual([items[2]]);
    expect(filterByTitle(items, '*')).toEqual([items[2]]);
    expect(() => filterByTitle(items, '[')).not.toThrow();
  });
  it('FR-15: không khớp → []; giữ thứ tự; không sửa đầu vào', () => {
    expect(filterByTitle(items, 'zzz')).toEqual([]);
    const input = [{ title: 'b họp' }, { title: 'a họp' }];
    const copy = structuredClone(input);
    const out = filterByTitle(input, 'hop');
    expect(out).toEqual(copy);
    expect(out).not.toBe(input);
    expect(input).toEqual(copy);
  });
  it('FR-15: mục thiếu title không gây lỗi, các mục khác vẫn lọc đúng', () => {
    const list = [{ title: 'Họp giao ban' }, {} as { title: string }, { title: undefined as unknown as string }];
    expect(() => filterByTitle(list, 'hop')).not.toThrow();
    expect(filterByTitle(list, 'hop')).toEqual([list[0]]);
    expect(filterByTitle(list, '')).toHaveLength(3);
  });
});
