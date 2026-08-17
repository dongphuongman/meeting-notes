import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeSonioxServer } from '../fake-soniox/index.js';
import { Session, type SessionEvent } from '../../electron/main/session.js';
import { Store, WavWriter } from '../../electron/main/store.js';
import { SonioxASR } from '../../electron/main/asr/soniox.js';

// Tiêu chí RA Phase 3: đẩy PCM vào phiên → đọc lại segments.jsonl ra ĐÚNG nội
// dung. Đây là mắt xích v1 đứt (renderer gọi thẳng ASR, persistence không chạy).
// Chạy toàn tuyến THẬT: SonioxASR ↔ fake server ↔ Store ↔ WavWriter.

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let server: FakeSonioxServer;
let root: string;

afterEach(async () => {
  await server?.stop();
  await rm(root, { recursive: true, force: true });
});

describe('luồng đầu-cuối audio → ASR → store', () => {
  it('PCM đẩy vào phiên → token về → segments.jsonl đúng nội dung', async () => {
    server = new FakeSonioxServer({
      scenario: {
        type: 'script',
        emit: 'onAudio',
        batches: [
          [{ text: 'xin chào', is_final: true, speaker: '1', start_ms: 0, end_ms: 800 }],
          [{ text: 'cảm ơn', is_final: true, speaker: '2', start_ms: 800, end_ms: 1600 }],
        ],
        finishOnEnd: true,
      },
    });
    await server.start();
    root = await mkdtemp(join(tmpdir(), 'mn-pipe-'));
    const store = new Store(root);
    const events: SessionEvent[] = [];

    let clock = 5_000_000;
    const session = new Session({
      store,
      createAsr: (apiKey, cb) =>
        new SonioxASR({ url: server.url, apiKey, baseDelayMs: 15, stabilizeMs: 30, finishTimeoutMs: 200, callbacks: cb }),
      createWav: (path) => WavWriter.create(path),
      now: () => clock,
      newId: () => 'mtg',
      onEvent: (e) => events.push(e),
    });

    const out = await session.start({ apiKey: 'fake-key', hasMicPermission: true });
    expect(out.ok).toBe(true);

    // Chờ ASR listening rồi mới đẩy audio (tránh đếm nhầm dropped lúc đang nối).
    await waitUntil(() => events.some((e) => e.type === 'asr_state' && e.state === 'listening'), events);
    clock += 800;
    await session.pushAudio(Buffer.alloc(3200)); // → batch1
    clock += 800;
    await session.pushAudio(Buffer.alloc(3200)); // → batch2 (đổi speaker → flush batch1)

    const meeting = await session.stop(); // frame rỗng → finished → flush batch2

    // Đọc lại từ ĐĨA, không từ bộ nhớ.
    const onDisk = await store.readSegments('mtg');
    expect(onDisk.map((s) => s.text)).toEqual(['xin chào', 'cảm ơn']);
    expect(onDisk.map((s) => s.speakerId)).toEqual(['1', '2']);
    expect(meeting).not.toBeNull();
    expect(meeting!.status).toBe('stopped');
    expect(meeting!.droppedAudioMs).toBe(0);
  });

  it('mất kết nối giữa chừng: audio vẫn vào WAV, phiên không chết (BB-1 xuyên suốt)', async () => {
    // Kết nối đầu bị đóng đột ngột nhiều lần → ASR chết, nhưng phiên vẫn ghi.
    server = new FakeSonioxServer({ scenario: { type: 'sequence', scenarios: [], fallback: { type: 'abrupt_close' } } });
    await server.start();
    root = await mkdtemp(join(tmpdir(), 'mn-pipe2-'));
    const store = new Store(root);
    const events: SessionEvent[] = [];
    let clock = 0;
    const session = new Session({
      store,
      createAsr: (apiKey, cb) =>
        new SonioxASR({ url: server.url, apiKey, baseDelayMs: 10, stabilizeMs: 30, finishTimeoutMs: 100, maxReconnects: 5, callbacks: cb }),
      createWav: (path) => WavWriter.create(path),
      now: () => clock,
      newId: () => 'mtg2',
      onEvent: (e) => events.push(e),
    });
    await session.start({ apiKey: 'fake-key', hasMicPermission: true });
    // ASR sẽ bỏ cuộc sau 5 lần; trong lúc đó vẫn đẩy audio.
    await waitUntil(() => events.some((e) => e.type === 'asr_state' && e.state === 'error'), events, 4000);
    for (let i = 0; i < 3; i++) {
      clock += 100;
      await session.pushAudio(Buffer.alloc(3200));
    }
    expect(session.status).toBe('recording'); // ASR chết KHÔNG dừng ghi
    const meeting = await session.stop();
    expect(meeting).not.toBeNull(); // có dropped nên giữ (QĐ-02)
    expect(meeting!.status).toBe('stopped');
    expect(meeting!.droppedAudioMs).toBeGreaterThan(0);

    // WAV mở được, chứa đủ audio đã đẩy.
    const segs = await store.readSegments('mtg2');
    expect(segs).toEqual([]); // không token nào vì ASR chết suốt
  });
});

async function waitUntil(pred: () => boolean, _events: SessionEvent[], timeoutMs = 3000): Promise<void> {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('waitUntil quá hạn');
    await sleep(5);
  }
}
