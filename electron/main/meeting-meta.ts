// Nhãn và ghim của cuộc họp (SRS-01, SRS-03). Kiểm tra đầu vào Ở MAIN
// (SRS-NFR-02): tham số đến từ renderer nên nhận `unknown`, không tin kiểu khai
// báo. Chỉ trả mã lỗi, không trả câu chữ — giao diện tự dịch. Không phụ thuộc
// Electron để test được ngoài app.

import type { Meeting, Store } from './store.js';
import { isSafeId, normalizeName, TAG_MAX, TAGS_PER_MEETING_MAX } from './validation.js';

export type MeetingUpdateResult =
  | { ok: true; meeting: Meeting }
  | {
      ok: false;
      reason: 'invalid_input' | 'empty' | 'too_long' | 'too_many' | 'not_found';
      length?: number;
      max?: number;
    };

const invalid: MeetingUpdateResult = { ok: false, reason: 'invalid_input' };
const notFound: MeetingUpdateResult = { ok: false, reason: 'not_found' };

/** Khoá so trùng: không phân biệt hoa thường nhưng GIỮ dấu ("Họp" ≠ "Hop"). */
const tagKey = (tag: string): string => normalizeName(tag).value.toLowerCase();

/** `tags` đọc từ đĩa có thể sai kiểu (file bị sửa tay) — chỉ lấy phần là chuỗi. */
const storedTags = (m: Meeting): string[] =>
  Array.isArray(m.tags) ? m.tags.filter((t): t is string => typeof t === 'string') : [];

export async function addTag(store: Store, meetingId: unknown, tag: unknown): Promise<MeetingUpdateResult> {
  if (!isSafeId(meetingId) || typeof tag !== 'string') return invalid;
  const { value, length } = normalizeName(tag);
  if (value === '') return { ok: false, reason: 'empty' };
  if (length > TAG_MAX) return { ok: false, reason: 'too_long', length, max: TAG_MAX };

  let full = false;
  const meeting = await store.updateMeeting(meetingId, (m) => {
    const tags = storedTags(m);
    // Đã có thì giữ cách viết cũ, kể cả khi đã đủ số nhãn.
    if (tags.some((t) => tagKey(t) === value.toLowerCase())) return false;
    if (tags.length >= TAGS_PER_MEETING_MAX) {
      full = true;
      return false;
    }
    m.tags = [...tags, value];
    return true;
  });
  if (!meeting) return notFound;
  if (full) return { ok: false, reason: 'too_many', max: TAGS_PER_MEETING_MAX };
  return { ok: true, meeting };
}

export async function removeTag(store: Store, meetingId: unknown, tag: unknown): Promise<MeetingUpdateResult> {
  if (!isSafeId(meetingId) || typeof tag !== 'string') return invalid;
  const key = tagKey(tag);
  const meeting = await store.updateMeeting(meetingId, (m) => {
    const tags = storedTags(m);
    const rest = tags.filter((t) => tagKey(t) !== key);
    if (rest.length === tags.length) return false;
    m.tags = rest;
    return true;
  });
  return meeting ? { ok: true, meeting } : notFound;
}

export async function setPinned(store: Store, meetingId: unknown, pinned: unknown): Promise<MeetingUpdateResult> {
  if (!isSafeId(meetingId) || typeof pinned !== 'boolean') return invalid;
  const meeting = await store.updateMeeting(meetingId, (m) => {
    m.pinned = pinned;
  });
  return meeting ? { ok: true, meeting } : notFound;
}
