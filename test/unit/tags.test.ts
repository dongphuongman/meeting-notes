import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type Meeting } from '../../electron/main/store.js';
import { addTag, removeTag, setPinned } from '../../electron/main/meeting-meta.js';
import { LIMITS } from '../../electron/main/ipc-contract.js';

let root: string;
let store: Store;

const base: Meeting = {
  id: 'm1', title: 'Họp', status: 'stopped', createdAt: 1, durationMs: 1,
  droppedAudioMs: 0, speakerNames: {},
};
const file = (): string => join(store.meetingDir('m1'), 'meeting.json');
const raw = async (): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(file(), 'utf8')) as Record<string, unknown>;
const tags = async (): Promise<unknown> => (await raw())['tags'];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mn-tag-'));
  store = new Store(root);
  await store.createMeeting(base);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('quy tắc nhãn (SRS-01)', () => {
  it('SRS-01: giới hạn lấy từ một nguồn', () => {
    expect(LIMITS.tagMax).toBe(30);
    expect(LIMITS.tagsPerMeetingMax).toBe(10);
  });

  it('SRS-01: chuẩn hoá NFC, bỏ ký tự điều khiển, gộp khoảng trắng, cắt hai đầu', async () => {
    const r = await addTag(store, 'm1', `  ${'Họp'.normalize('NFD')}\t\n  khách  `);
    expect(r.ok && r.meeting.tags).toEqual(['Họp khách']);
    expect(await tags()).toEqual(['Họp khách']);
  });

  it('SRS-01: 1 và 30 grapheme được nhận; 31 bị từ chối, không tự cắt', async () => {
    expect((await addTag(store, 'm1', 'a')).ok).toBe(true);
    expect((await addTag(store, 'm1', '👨‍👩‍👧'.repeat(30))).ok).toBe(true);
    const before = await readFile(file(), 'utf8');
    expect(await addTag(store, 'm1', 'b'.repeat(31))).toEqual({ ok: false, reason: 'too_long', length: 31, max: 30 });
    expect(await readFile(file(), 'utf8')).toBe(before);
  });

  it('SRS-01: rỗng sau chuẩn hoá → empty', async () => {
    expect(await addTag(store, 'm1', ' \t ')).toEqual({ ok: false, reason: 'empty' });
    expect(await tags()).toBeUndefined();
  });

  it('SRS-01: trùng không phân biệt hoa thường và NFC/NFD, nhưng giữ dấu', async () => {
    await addTag(store, 'm1', 'Họp');
    await addTag(store, 'm1', 'họp');
    await addTag(store, 'm1', 'HỌP'.normalize('NFD'));
    expect(await tags()).toEqual(['Họp']);
    await addTag(store, 'm1', 'Hop');
    expect(await tags()).toEqual(['Họp', 'Hop']);
  });

  it('SRS-01: nhãn thứ 11 → too_many; nhãn đã có vẫn ok khi đã đủ 10', async () => {
    for (let i = 0; i < 10; i++) await addTag(store, 'm1', `T${i}`);
    const before = await readFile(file(), 'utf8');
    expect(await addTag(store, 'm1', 'T10')).toEqual({ ok: false, reason: 'too_many', max: 10 });
    expect((await addTag(store, 'm1', 't3')).ok).toBe(true);
    expect(await readFile(file(), 'utf8')).toBe(before);
  });

  it('SRS-01: gỡ không phân biệt hoa thường; gỡ nhãn không có vẫn ok và không ghi', async () => {
    await addTag(store, 'm1', 'Khách Hàng');
    await addTag(store, 'm1', 'Nội bộ');
    const r = await removeTag(store, 'm1', ' khách  hàng ');
    expect(r.ok && r.meeting.tags).toEqual(['Nội bộ']);
    const before = await readFile(file(), 'utf8');
    expect((await removeTag(store, 'm1', 'không có')).ok).toBe(true);
    expect(await readFile(file(), 'utf8')).toBe(before);
  });
});

describe('ghim (SRS-03)', () => {
  it('SRS-03: ghim và bỏ ghim còn sau khi tạo lại Store', async () => {
    const on = await setPinned(store, 'm1', true);
    expect(on.ok && on.meeting.pinned).toBe(true);
    expect((await new Store(root).readMeeting('m1'))!.pinned).toBe(true);
    await setPinned(store, 'm1', false);
    expect((await new Store(root).readMeeting('m1'))!.pinned).toBe(false);
  });
});

describe('kiểm tra đầu vào ở main (SRS-NFR-02)', () => {
  const invalid = { ok: false, reason: 'invalid_input' };

  it('SRS-NFR-02: id không an toàn hoặc sai kiểu → invalid_input, không file nào đổi', async () => {
    const before = await readFile(file(), 'utf8');
    for (const id of ['../m1', 'a/b', '', 'x'.repeat(65), 5, null, undefined, {}]) {
      expect(await addTag(store, id, 'a')).toEqual(invalid);
      expect(await removeTag(store, id, 'a')).toEqual(invalid);
      expect(await setPinned(store, id, true)).toEqual(invalid);
    }
    for (const tag of [5, null, undefined, ['a'], {}]) {
      expect(await addTag(store, 'm1', tag)).toEqual(invalid);
      expect(await removeTag(store, 'm1', tag)).toEqual(invalid);
    }
    for (const p of ['true', 1, 0, null, undefined]) expect(await setPinned(store, 'm1', p)).toEqual(invalid);
    expect(await readFile(file(), 'utf8')).toBe(before);
    expect(await readdir(join(root, 'meetings'))).toEqual(['m1']);
  });

  it('SRS-NFR-02: id hợp lệ nhưng không có cuộc họp → not_found, không tạo thư mục', async () => {
    const notFound = { ok: false, reason: 'not_found' };
    expect(await addTag(store, 'nope', 'a')).toEqual(notFound);
    expect(await removeTag(store, 'nope', 'a')).toEqual(notFound);
    expect(await setPinned(store, 'nope', true)).toEqual(notFound);
    expect(await readdir(join(root, 'meetings'))).toEqual(['m1']);
  });
});

describe('dữ liệu cũ (SRS-NFR-01)', () => {
  const legacy = { ...base, summary: 'tóm tắt', extra: { a: [1, 2] } };

  it('SRS-NFR-01: thêm nhãn và ghim giữ nguyên mọi trường khác, kể cả trường lạ', async () => {
    await writeFile(file(), JSON.stringify(legacy), 'utf8');
    await addTag(store, 'm1', 'a');
    await setPinned(store, 'm1', true);
    expect(await raw()).toEqual({ ...legacy, tags: ['a'], pinned: true });
  });

  it('SRS-NFR-01: chỉ đọc thì không ghi lại file', async () => {
    const text = JSON.stringify({ ...legacy, tags: 'sai' });
    await writeFile(file(), text, 'utf8');
    await store.readMeeting('m1');
    await store.listMeetings();
    expect(await readFile(file(), 'utf8')).toBe(text);
  });

  it('SRS-NFR-01: tags hỏng trong file không làm sập', async () => {
    for (const bad of ['abc', 5, null, { a: 1 }, [1, null, 'ok']]) {
      await writeFile(file(), JSON.stringify({ ...base, tags: bad }), 'utf8');
      const read = (await store.readMeeting('m1'))!;
      expect(read.tags ?? []).toEqual(Array.isArray(bad) ? ['ok'] : []);
      expect((await store.listMeetings())[0]!.tags ?? []).toEqual(read.tags ?? []);
      expect((await setPinned(store, 'm1', true)).ok).toBe(true);
      expect(await tags()).toEqual(bad); // ghim không được đụng tới trường khác
      expect((await removeTag(store, 'm1', 'zzz')).ok).toBe(true);
      expect((await addTag(store, 'm1', 'mới')).ok).toBe(true);
      expect(await tags()).toEqual(Array.isArray(bad) ? ['ok', 'mới'] : ['mới']);
    }
  });

  it('SRS-NFR-01: meeting.json không phải object → not_found, không ghi đè', async () => {
    await mkdir(store.meetingDir('m1'), { recursive: true });
    for (const text of ['{hỏng', '[1]', 'null', '5']) {
      await writeFile(file(), text, 'utf8');
      expect(await addTag(store, 'm1', 'a')).toEqual({ ok: false, reason: 'not_found' });
      expect(await readFile(file(), 'utf8')).toBe(text);
    }
  });
});
