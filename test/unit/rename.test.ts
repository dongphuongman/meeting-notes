import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renameSpeaker, renameMeeting } from '../../electron/main/summarizer.js';
import { Store, type Meeting } from '../../electron/main/store.js';

// Phase 6 (QĐ-05) — đổi tên người nói: đánh dấu tóm tắt cũ + XOÁ cache map-reduce
// (FR-42, chỗ dễ thành bug ngầm nhất). KHÔNG tự sinh lại tóm tắt.

let root: string;
let store: Store;

async function seed(over: Partial<Meeting> = {}): Promise<void> {
  await store.createMeeting({
    id: 'm1', title: 'Họp', status: 'done', createdAt: 1, durationMs: 1,
    droppedAudioMs: 0, speakerNames: {}, ...over,
  });
}
const cachePath = (): string => join(store.meetingDir('m1'), 'summary-partials.json');
async function seedCache(): Promise<void> {
  await writeFile(cachePath(), JSON.stringify({ partials: { '0': 'cũ' } }), 'utf8');
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mn-ren-'));
  store = new Store(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('đổi tên người nói (QĐ-05)', () => {
  it('TC-REN-001: đổi khi chưa có tóm tắt → tên đổi, summaryStale vẫn false', async () => {
    await seed({ summary: null });
    const r = await renameSpeaker({ store }, 'm1', '1', 'Anh Tuấn');
    expect(r.ok).toBe(true);
    const m = await store.readMeeting('m1');
    expect(m!.speakerNames['1']).toBe('Anh Tuấn');
    expect(m!.summaryStale ?? false).toBe(false);
  });

  it('TC-REN-002: đổi khi đã có tóm tắt → summaryStale=true, nội dung cũ GIỮ NGUYÊN', async () => {
    await seed({ summary: 'Tóm tắt cũ' });
    await renameSpeaker({ store }, 'm1', '1', 'Anh Tuấn');
    const m = await store.readMeeting('m1');
    expect(m!.summaryStale).toBe(true);
    expect(m!.summary).toBe('Tóm tắt cũ'); // không tự ghi đè
  });

  it('TC-REN-003: đổi tên XOÁ cache map-reduce (FR-42)', async () => {
    await seed({ summary: 'x' });
    await seedCache();
    await renameSpeaker({ store }, 'm1', '1', 'Anh Tuấn');
    await expect(stat(cachePath())).rejects.toThrow();
  });

  it('TC-REN-006/007: tên rỗng / toàn khoảng trắng → từ chối, tên cũ giữ nguyên', async () => {
    await seed({ speakerNames: { '1': 'Cũ' } });
    for (const bad of ['', '   ']) {
      const r = await renameSpeaker({ store }, 'm1', '1', bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).toBe('Tên người nói không được để trống.');
    }
    expect((await store.readMeeting('m1'))!.speakerNames['1']).toBe('Cũ');
  });

  it('TC-REN-008: cắt khoảng trắng thừa', async () => {
    await seed();
    await renameSpeaker({ store }, 'm1', '1', '  Anh Tuấn  ');
    expect((await store.readMeeting('m1'))!.speakerNames['1']).toBe('Anh Tuấn');
  });

  it('TC-REN-009: tên tiếng Việt có dấu giữ nguyên văn (còn sau khi đọc lại — TC-REN-012)', async () => {
    await seed();
    await renameSpeaker({ store }, 'm1', '2', 'Nguyễn Thị Hồng Ánh');
    expect((await store.readMeeting('m1'))!.speakerNames['2']).toBe('Nguyễn Thị Hồng Ánh');
  });

  it('TC-REN-010: đổi 3 người liên tiếp → chỉ 1 cờ stale, cache xoá, không gọi API', async () => {
    await seed({ summary: 'x' });
    await seedCache();
    await renameSpeaker({ store }, 'm1', '1', 'A');
    await renameSpeaker({ store }, 'm1', '2', 'B');
    await renameSpeaker({ store }, 'm1', '3', 'C');
    const m = await store.readMeeting('m1');
    expect(m!.summaryStale).toBe(true);
    expect(m!.speakerNames).toEqual({ '1': 'A', '2': 'B', '3': 'C' });
    await expect(stat(cachePath())).rejects.toThrow();
    // renameSpeaker không có đường gọi LLM — bản chất không tốn lượt nào.
  });
});

describe('đổi tên cuộc họp (FR-19)', () => {
  it('đổi tên hợp lệ → lưu, cắt khoảng trắng', async () => {
    await seed({ title: 'Cuộc họp mới' });
    const r = await renameMeeting({ store }, 'm1', '  Họp kế hoạch quý 4  ');
    expect(r.ok).toBe(true);
    expect((await store.readMeeting('m1'))!.title).toBe('Họp kế hoạch quý 4');
  });

  it('tên rỗng → từ chối, tên cũ giữ nguyên (FR-48/QĐ-06)', async () => {
    await seed({ title: 'Cũ' });
    const r = await renameMeeting({ store }, 'm1', '   ');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toBe('Tên cuộc họp không được để trống.');
    expect((await store.readMeeting('m1'))!.title).toBe('Cũ');
  });

  it('quá 200 ký tự → từ chối kèm số hiện tại', async () => {
    await seed();
    const r = await renameMeeting({ store }, 'm1', 'a'.repeat(201));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('tối đa 200 ký tự. Hiện tại 201.');
  });
});
