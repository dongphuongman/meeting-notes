import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sweepUnfinished, recoverMeeting, discardMeeting } from '../../electron/main/recovery.js';
import { Store, WavWriter, type Meeting } from '../../electron/main/store.js';

// Phase 5/6 (FR-16) — khôi phục sau crash. Cuộc họp kẹt ở 'recording' + WAV chưa
// vá header. Quy tắc GIỮ/XOÁ khi khôi phục (khác QĐ-02 lúc stop): giữ nếu có
// segment HOẶC WAV ≥ 5 giây; ngược lại xoá (rác do crash ngay sau khi bắt đầu).

let root: string;
let store: Store;

async function seedCrashed(id: string, wavMs: number, segTexts: string[]): Promise<void> {
  await store.createMeeting({
    id, title: 'Kẹt', status: 'recording', createdAt: 1, durationMs: 0,
    droppedAudioMs: 0, speakerNames: {},
  });
  // WAV với dataBytes = wavMs * 32 (16 kHz s16le), đóng KHÔNG vá header (mô phỏng crash).
  const w = await WavWriter.create(join(store.meetingDir(id), 'audio.wav'));
  if (wavMs > 0) await w.write(Buffer.alloc(wavMs * 32));
  await w.close();
  for (const t of segTexts) await store.appendSegment(id, { speakerId: '1', text: t, startMs: 0, endMs: 1 });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mn-rec-'));
  store = new Store(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('sweepUnfinished — quyết định giữ/xoá (TC-Q2-007…010)', () => {
  it('TC-Q2-007: WAV 4900 ms, 0 segment → xoá', async () => {
    await seedCrashed('a', 4900, []);
    const kept = await sweepUnfinished(store);
    expect(kept).toHaveLength(0);
    expect(await store.readMeeting('a')).toBeNull();
  });

  it('TC-Q2-008: WAV 5000 ms, 0 segment → giữ (ngưỡng là "nhỏ hơn 5 giây")', async () => {
    await seedCrashed('b', 5000, []);
    const kept = await sweepUnfinished(store);
    expect(kept.map((m) => m.id)).toEqual(['b']);
    expect(await store.readMeeting('b')).not.toBeNull();
  });

  it('TC-Q2-009: WAV dài (30 s), 0 segment → giữ (ASR chết sau crash)', async () => {
    await seedCrashed('c', 30_000, []);
    expect((await sweepUnfinished(store)).map((m) => m.id)).toEqual(['c']);
  });

  it('TC-Q2-010: WAV 2 s nhưng có 1 segment → giữ (có segment thì bỏ ngưỡng thời lượng)', async () => {
    await seedCrashed('d', 2000, ['xin chào']);
    expect((await sweepUnfinished(store)).map((m) => m.id)).toEqual(['d']);
  });

  it('vá lại header WAV cho cuộc được giữ (crash để header size 0)', async () => {
    await seedCrashed('e', 5000, []);
    await sweepUnfinished(store);
    const { readFile } = await import('node:fs/promises');
    const buf = await readFile(join(store.meetingDir('e'), 'audio.wav'));
    expect(buf.readUInt32LE(40)).toBe(5000 * 32); // header đã vá
  });

  it('chỉ quét cuộc đang recording, không đụng cuộc đã done', async () => {
    await seedCrashed('rec', 6000, []);
    await store.createMeeting({
      id: 'done', title: 'Xong', status: 'done', createdAt: 1, durationMs: 1000,
      droppedAudioMs: 0, speakerNames: {},
    });
    const kept = await sweepUnfinished(store);
    expect(kept.map((m) => m.id)).toEqual(['rec']);
    expect(await store.readMeeting('done')).not.toBeNull();
  });
});

describe('recoverMeeting / discardMeeting', () => {
  it('recover → status stopped, durationMs lấy từ WAV', async () => {
    await seedCrashed('a', 8000, ['a']);
    await sweepUnfinished(store);
    const m = await recoverMeeting(store, 'a');
    expect(m!.status).toBe('stopped');
    expect(m!.durationMs).toBe(8000); // 8000 ms từ WAV
    expect((await store.readMeeting('a'))!.status).toBe('stopped');
  });

  it('discard → xoá hẳn', async () => {
    await seedCrashed('a', 8000, ['a']);
    await sweepUnfinished(store);
    await discardMeeting(store, 'a');
    expect(await store.readMeeting('a')).toBeNull();
  });

  it('recover cuộc không tồn tại → null', async () => {
    expect(await recoverMeeting(store, 'x' as Meeting['id'])).toBeNull();
  });
});
