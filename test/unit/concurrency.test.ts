import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, WavWriter, type Meeting } from '../../electron/main/store.js';
import { Session } from '../../electron/main/session.js';
import { addTag, setPinned } from '../../electron/main/meeting-meta.js';
import {
  summarize,
  renameSpeaker,
  renameMeeting,
  beginSummary,
  endSummary,
  LLMError,
  type LLMClient,
} from '../../electron/main/summarizer.js';
import { recoverMeeting } from '../../electron/main/recovery.js';
import type { ASRCallbacks } from '../../electron/main/asr/types.js';

let root: string;
let store: Store;
let asr: ASRCallbacks;
let clock: number;

const base: Meeting = {
  id: 'm1', title: 'Họp', status: 'stopped', createdAt: 1, durationMs: 1,
  droppedAudioMs: 0, speakerNames: {},
};
const seg = { speakerId: '1', text: 'xin chào', startMs: 0, endMs: 500 };

async function seed(over: Partial<Meeting> = {}, segments = 1): Promise<void> {
  await store.createMeeting({ ...base, ...over });
  for (let i = 0; i < segments; i++) await store.appendSegment('m1', seg);
}
const read = async (): Promise<Meeting> => (await store.readMeeting('m1'))!;
const exists = (p: string): Promise<boolean> => stat(p).then(() => true, () => false);

/** LLM dừng ở mỗi lượt gọi cho tới khi test cho chạy tiếp. */
function gatedLLM() {
  const pending: { resolve: (s: string) => void; reject: (e: Error) => void }[] = [];
  let arrived: () => void = () => {};
  const llm: LLMClient = {
    complete: () =>
      new Promise<string>((resolve, reject) => {
        pending.push({ resolve, reject });
        arrived();
      }),
  };
  const next = async () => {
    while (pending.length === 0) await new Promise<void>((r) => (arrived = r));
    return pending.shift()!;
  };
  return { llm, next };
}

function makeSession(): Session {
  return new Session({
    store,
    createAsr: (_k, cb) => {
      asr = cb;
      return { state: 'idle', start: async () => {}, pushAudio: () => {}, stop: async () => {} };
    },
    createWav: (path) => WavWriter.create(path),
    now: () => clock,
    newId: () => 'm1',
  });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mn-conc-'));
  store = new Store(root);
  clock = 1_000_000;
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('hàng đợi theo cuộc họp (SRS-NFR-01)', () => {
  it('SRS-01: hai addTag cùng lúc giữ cả hai', async () => {
    await seed();
    await Promise.all([addTag(store, 'm1', 'a'), addTag(store, 'm1', 'b'), setPinned(store, 'm1', true)]);
    expect(await read()).toMatchObject({ tags: ['a', 'b'], pinned: true });
  });

  it('SRS-NFR-01: một lần lỗi không làm kẹt các lần sau', async () => {
    await seed();
    const failed = store.updateMeeting('m1', () => {
      throw new Error('boom');
    });
    const next = addTag(store, 'm1', 'a');
    await expect(failed).rejects.toThrow('boom');
    expect((await next).ok).toBe(true);
  });

  it('SRS-NFR-01: đổi tên, đổi người nói, khôi phục chạy đồng thời không mất nhãn/ghim', async () => {
    await seed({ status: 'recording' });
    await Promise.all([
      addTag(store, 'm1', 'a'),
      renameMeeting({ store }, 'm1', 'Tên mới'),
      renameSpeaker({ store }, 'm1', '1', 'An'),
      recoverMeeting(store, 'm1'),
      setPinned(store, 'm1', true),
    ]);
    expect(await read()).toMatchObject({
      tags: ['a'], pinned: true, title: 'Tên mới', speakerNames: { '1': 'An' }, status: 'stopped',
    });
  });

  it('SRS-NFR-01: cập nhật đang chờ không tạo lại cuộc họp vừa xoá', async () => {
    await seed();
    const [, r] = await Promise.all([store.deleteMeeting('m1'), addTag(store, 'm1', 'a')]);
    expect(r).toEqual({ ok: false, reason: 'not_found' });
    expect(await exists(store.meetingDir('m1'))).toBe(false);
  });
});

describe('tóm tắt không ghi đè (SRS-NFR-01)', () => {
  const run = (llm: LLMClient, contextWindow?: number) =>
    summarize({ store, llm }, 'm1', { hasApiKey: true, contextWindow });

  it('SRS-01: gắn nhãn khi LLM đang chạy xong ngay; còn cả nhãn lẫn tóm tắt', async () => {
    await seed();
    const { llm, next } = gatedLLM();
    await beginSummary(store, 'm1');
    const done = run(llm);
    const call = await next();
    await addTag(store, 'm1', 'a'); // không được chờ LLM
    await setPinned(store, 'm1', true);
    call.resolve('TÓM TẮT');
    expect((await done).ok).toBe(true);
    await endSummary(store, 'm1', true);
    expect(await read()).toMatchObject({
      tags: ['a'], pinned: true, summary: 'TÓM TẮT', summaryStale: false, status: 'done',
    });
  });

  it('SRS-NFR-01: đổi trạng thái tóm tắt không làm mất nhãn; lỗi thì lùi về stopped', async () => {
    await seed({ status: 'done' });
    await Promise.all([addTag(store, 'm1', 'a'), beginSummary(store, 'm1'), addTag(store, 'm1', 'b')]);
    expect(await read()).toMatchObject({ tags: ['a', 'b'], status: 'summarizing' });
    await Promise.all([setPinned(store, 'm1', true), endSummary(store, 'm1', false)]);
    expect(await read()).toMatchObject({ tags: ['a', 'b'], pinned: true, status: 'stopped' });
  });

  it('SRS-NFR-01: cuộc đang ghi không bị tóm tắt đổi trạng thái', async () => {
    await seed({ status: 'recording' });
    await beginSummary(store, 'm1');
    await endSummary(store, 'm1', true);
    expect((await read()).status).toBe('recording');
  });

  it('SRS-NFR-01: đổi tên người nói lúc đang tóm tắt → summaryStale true', async () => {
    await seed();
    const { llm, next } = gatedLLM();
    const done = run(llm);
    const call = await next();
    await renameSpeaker({ store }, 'm1', '1', 'An');
    call.resolve('tên cũ');
    await done;
    expect(await read()).toMatchObject({ summary: 'tên cũ', summaryStale: true, speakerNames: { '1': 'An' } });
  });

  it('SRS-NFR-01: đổi tên giữa chừng rồi LLM lỗi → không để lại cache mang tên cũ', async () => {
    await seed({}, 3);
    const { llm, next } = gatedLLM();
    const done = run(llm, 10);
    const first = await next();
    await renameSpeaker({ store }, 'm1', '1', 'An');
    first.resolve('khối 1 tên cũ');
    (await next()).reject(new LLMError('server_error'));
    expect((await done).ok).toBe(false);
    expect(await exists(join(store.meetingDir('m1'), 'summary-partials.json'))).toBe(false);
  });

  for (const outcome of ['thành công', 'lỗi'] as const) {
    it(`SRS-NFR-01: xoá trong lúc tóm tắt (LLM ${outcome}) → cuộc họp không sống lại`, async () => {
      await seed();
      const { llm, next } = gatedLLM();
      await beginSummary(store, 'm1');
      const done = run(llm);
      const call = await next();
      await store.deleteMeeting('m1');
      if (outcome === 'lỗi') call.reject(new LLMError('timeout'));
      else call.resolve('x');
      expect((await done).ok).toBe(false);
      await endSummary(store, 'm1', outcome !== 'lỗi');
      expect(await exists(store.meetingDir('m1'))).toBe(false);
    });
  }
});

describe('đang ghi âm (SRS-NFR-01)', () => {
  async function start(): Promise<Session> {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    return s;
  }

  it('SRS-03: ghim và nhãn giữ qua nhịp 30 giây và lúc dừng', async () => {
    const s = await start();
    asr.onSegment?.(seg);
    await addTag(store, 'm1', 'a');
    await setPinned(store, 'm1', true);
    clock += 30_000;
    await s.updateDuration();
    expect(await read()).toMatchObject({ tags: ['a'], pinned: true, durationMs: 30_000, status: 'recording' });
    clock += 1000;
    await Promise.all([s.updateDuration(), addTag(store, 'm1', 'b')]);
    await renameMeeting({ store }, 'm1', 'Đặt lúc đang ghi');
    const [result] = await Promise.all([s.stop(), addTag(store, 'm1', 'c')]);
    const saved = await read();
    expect(saved).toMatchObject({
      tags: ['a', 'b', 'c'], pinned: true, status: 'stopped', durationMs: 31_000, title: 'Đặt lúc đang ghi',
    });
    expect(result).toMatchObject({ pinned: true, status: 'stopped' });
  });

  it('SRS-NFR-01: meeting.json hỏng khi đang ghi → vẫn lưu từ bản trong bộ nhớ', async () => {
    const s = await start();
    asr.onSegment?.(seg);
    await addTag(store, 'm1', 'a');
    clock += 30_000;
    await s.updateDuration(); // bộ nhớ nhận nhãn mới nhất
    const file = join(store.meetingDir('m1'), 'meeting.json');
    await writeFile(file, '{hỏng', 'utf8');
    await s.updateDuration();
    expect(await read()).toMatchObject({ status: 'recording', tags: ['a'] });
    await writeFile(file, '{hỏng', 'utf8');
    expect(await s.stop()).toMatchObject({ status: 'stopped', tags: ['a'] });
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ status: 'stopped' });
  });

  it('SRS-NFR-01: cuộc rỗng vẫn bị xoá dù đã ghim và có nhãn (QĐ-02)', async () => {
    const s = await start();
    await addTag(store, 'm1', 'a');
    await setPinned(store, 'm1', true);
    expect(await s.stop()).toBeNull();
    expect(await exists(store.meetingDir('m1'))).toBe(false);
  });

  it('SRS-NFR-01: xoá cuộc đang ghi → nhịp 30 giây và dừng không tạo lại', async () => {
    const s = await start();
    asr.onSegment?.(seg);
    await s.flushPersist();
    await store.deleteMeeting('m1');
    await s.updateDuration();
    expect(await s.stop()).toBeNull();
    expect(await exists(store.meetingDir('m1'))).toBe(false);
  });
});
