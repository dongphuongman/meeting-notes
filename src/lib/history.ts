// Lọc theo nhãn, sắp xếp và thứ tự ghim ở trang Lịch sử. Hàm thuần, không sửa đầu vào.

import { filterByTitle } from './search.js';

/**
 * Trường của meeting.json mà Meeting chưa khai báo (backend đang thêm). Giao kiểu
 * nên vẫn đúng khi Meeting có thật hai trường này.
 */
export type WithHistoryFields<T> = T & { tags?: string[]; pinned?: boolean };

/** createdAt/durationMs để tuỳ chọn vì meeting.json cũ có thể thiếu. */
export type HistoryItem = WithHistoryFields<{
  id: string;
  title: string;
  createdAt?: number;
  durationMs?: number;
}>;

export type SortKey = 'newest' | 'oldest' | 'longest';
export const SORT_KEYS: SortKey[] = ['newest', 'oldest', 'longest'];

export interface TagOption {
  key: string;
  label: string;
}

/** Gộp hoa/thường và NFC/NFD nhưng giữ dấu: "Họp" và "Hop" là hai nhãn. */
export function tagKey(tag: string): string {
  return tag.normalize('NFC').toLowerCase();
}

export function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Nhãn hợp lệ của một cuộc họp, mỗi khóa một lần. Dữ liệu trên đĩa nên không tin kiểu. */
export function tagsOf(item: { tags?: unknown }): string[] {
  if (!Array.isArray(item.tags)) return [];
  const byKey = new Map<string, string>();
  for (const tag of item.tags as unknown[]) {
    if (typeof tag !== 'string' || tag.trim() === '') continue;
    const key = tagKey(tag);
    if (!byKey.has(key)) byKey.set(key, tag);
  }
  return [...byKey.values()];
}

function compareId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Cuộc mới hơn đứng trước; cùng thời điểm thì theo id để thứ tự luôn ổn định. */
function newestFirst(a: HistoryItem, b: HistoryItem): number {
  return numberOrZero(b.createdAt) - numberOrZero(a.createdAt) || compareId(a.id, b.id);
}

const comparators: Record<SortKey, (a: HistoryItem, b: HistoryItem) => number> = {
  newest: newestFirst,
  oldest: (a, b) => numberOrZero(a.createdAt) - numberOrZero(b.createdAt) || compareId(a.id, b.id),
  longest: (a, b) => numberOrZero(b.durationMs) - numberOrZero(a.durationMs) || newestFirst(a, b),
};

const collator = new Intl.Collator('vi');

/** Mọi nhãn đang dùng, viết theo cuộc họp mới nhất, xếp theo bảng chữ cái tiếng Việt. */
export function collectTags(items: readonly HistoryItem[]): TagOption[] {
  const byKey = new Map<string, string>();
  for (const item of [...items].sort(newestFirst)) {
    for (const tag of tagsOf(item)) {
      const key = tagKey(tag);
      if (!byKey.has(key)) byKey.set(key, tag);
    }
  }
  return [...byKey]
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => collator.compare(a.key, b.key) || compareId(a.key, b.key));
}

/** Lọc (từ khoá và nhãn) trước, rồi mới sắp xếp và đưa cuộc ghim lên đầu. */
export function viewMeetings<T extends HistoryItem>(
  items: readonly T[],
  options: { query: string; tag: string | null; sort: SortKey },
): T[] {
  const { query, tag, sort } = options;
  const matched = filterByTitle(items, query).filter(
    (item) => tag === null || tagsOf(item).some((own) => tagKey(own) === tag),
  );
  return matched.sort(
    (a, b) => Number(b.pinned === true) - Number(a.pinned === true) || comparators[sort](a, b),
  );
}
