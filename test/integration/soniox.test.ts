import { describe, it, expect, afterEach } from 'vitest';
import { FakeSonioxServer, type Scenario } from '../fake-soniox/index.js';
import { SonioxASR } from '../../electron/main/asr/soniox.js';
import type { ASRState, ASRError, Segment } from '../../electron/main/asr/types.js';

// Phase 2 — reconnect + đấu nối provider với fake server. Phủ TC-RC-001…008,
// cùng vài ca SEG đầu-cuối (finished flush, baseMs qua reconnect) và BB-4.
// Dùng baseDelayMs/stabilizeMs nhỏ để test nhanh mà vẫn giữ đúng ngữ nghĩa.

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function waitUntil(pred: () => boolean, timeoutMs = 5000): Promise<void> {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('waitUntil quá hạn');
    await sleep(5);
  }
}

let server: FakeSonioxServer;
let asr: SonioxASR | undefined;

afterEach(async () => {
  await asr?.stop();
  asr = undefined;
  await server?.stop();
});

interface Rec {
  states: ASRState[];
  errors: ASRError[];
  reconnects: { attempt: number; delayMs: number }[];
  segments: Segment[];
  partials: { text: string; speakerId: string }[];
  dropped: number;
}

async function boot(scenario: Scenario, opts: Partial<ConstructorParameters<typeof SonioxASR>[0]> = {}) {
  server = new FakeSonioxServer({ scenario });
  await server.start();
  const rec: Rec = { states: [], errors: [], reconnects: [], segments: [], partials: [], dropped: 0 };
  asr = new SonioxASR({
    url: server.url,
    apiKey: 'fake-key',
    baseDelayMs: 15,
    stabilizeMs: 40,
    finishTimeoutMs: 150,
    maxReconnects: 5,
    ...opts,
    callbacks: {
      onStateChange: (s) => rec.states.push(s),
      onError: (e) => rec.errors.push(e),
      onReconnect: (attempt, delayMs) => rec.reconnects.push({ attempt, delayMs }),
      onSegment: (s) => rec.segments.push(s),
      onPartial: (text, speakerId) => rec.partials.push({ text, speakerId }),
      onDroppedAudio: (bytes) => (rec.dropped += bytes),
    },
  });
  return rec;
}

describe('reconnect (FR-09)', () => {
  it('TC-RC-001: rớt 1 lần rồi nối lại được, state về listening', async () => {
    const rec = await boot({ type: 'sequence', scenarios: [{ type: 'abrupt_close' }], fallback: { type: 'silent' } });
    await asr!.start();
    await waitUntil(() => asr!.state === 'listening' && server.connectionCount >= 2);
    expect(rec.states).toContain('reconnecting');
    expect(asr!.state).toBe('listening');
  });

  it('TC-RC-004: đóng 6 lần → dừng, state error, thông báo nhắc audio vẫn được lưu', async () => {
    const rec = await boot({ type: 'sequence', scenarios: [], fallback: { type: 'abrupt_close' } });
    await asr!.start();
    await waitUntil(() => asr!.state === 'error');
    expect(server.connectionCount).toBe(6); // 1 lần đầu + 5 lần thử lại
    expect(rec.errors.at(-1)!.message).toMatch(/lưu/i);
  });

  it('TC-RC-005: nối lại thành công đặt lại bộ đếm về 0, lại đủ 5 lần (BB-3)', async () => {
    const rec = await boot(
      {
        type: 'sequence',
        scenarios: [
          { type: 'abrupt_close' },
          { type: 'abrupt_close' },
          { type: 'abrupt_close' },
          { type: 'abrupt_close', afterMs: 70 }, // mở đủ lâu để vượt stabilizeMs → reset
          { type: 'abrupt_close' },
          { type: 'abrupt_close' },
          { type: 'abrupt_close' },
          { type: 'abrupt_close' },
          { type: 'abrupt_close' },
        ],
        fallback: { type: 'abrupt_close' },
      },
      { stabilizeMs: 30 },
    );
    await asr!.start();
    await waitUntil(() => asr!.state === 'error', 9000);
    // Không reset thì bỏ cuộc ở kết nối thứ 6; có reset ở kết nối thứ 4 nên đi tới 9.
    expect(server.connectionCount).toBe(9);
    // Chuỗi attempt phải thấy có "quay về 1" sau khi đã lên cao (dấu hiệu reset).
    const attempts = rec.reconnects.map((r) => r.attempt);
    expect(attempts.filter((a) => a === 1).length).toBeGreaterThanOrEqual(2);
  });

  it('TC-RC-006: đẩy PCM khi đang reconnecting → không throw, báo dropped (BB-1)', async () => {
    const rec = await boot(
      { type: 'sequence', scenarios: [{ type: 'abrupt_close' }], fallback: { type: 'silent' } },
      { baseDelayMs: 300 },
    );
    await asr!.start();
    await waitUntil(() => asr!.state === 'reconnecting');
    expect(() => asr!.pushAudio(Buffer.alloc(320))).not.toThrow();
    expect(rec.dropped).toBe(320);
  });

  it('TC-RC-007: stop khi đang chờ backoff → resolve ngay (<100ms), không nối lại', async () => {
    await boot({ type: 'sequence', scenarios: [], fallback: { type: 'abrupt_close' } }, { baseDelayMs: 5000 });
    await asr!.start();
    await waitUntil(() => asr!.state === 'reconnecting');
    const before = server.connectionCount;
    const t0 = Date.now();
    await asr!.stop();
    expect(Date.now() - t0).toBeLessThan(100);
    expect(asr!.state).toBe('finished');
    await sleep(120);
    expect(server.connectionCount).toBe(before); // không nối lại sau stop
  });

  it('TC-RC-008: unauthenticated → KHÔNG reconnect, báo lỗi ngay', async () => {
    const rec = await boot({ type: 'error', errorType: 'unauthenticated' });
    await asr!.start();
    await waitUntil(() => asr!.state === 'error');
    expect(rec.errors.at(-1)!.errorType).toBe('unauthenticated');
    expect(rec.errors.at(-1)!.recoverable).toBe(false);
    const c = server.connectionCount;
    await sleep(120);
    expect(server.connectionCount).toBe(c); // không thử lại
    expect(c).toBe(1);
  });
});

describe('xoay phiên chủ động (FR-10)', () => {
  it('tự xoay kết nối sau rotateAfterMs, vẫn listening, KHÔNG tính là reconnect', async () => {
    const rec = await boot({ type: 'silent' }, { rotateAfterMs: 80, stabilizeMs: 30 });
    await asr!.start();
    // Mỗi ~80ms xoay một lần → nhiều kết nối, nhưng không lỗi, không reconnect.
    await waitUntil(() => server.connectionCount >= 3, 3000);
    expect(asr!.state).toBe('listening');
    expect(rec.reconnects).toHaveLength(0); // xoay KHÔNG đi qua scheduleReconnect
    expect(rec.errors).toHaveLength(0);
  });
});

describe('dừng phiên theo trạng thái ASR (QĐ-04)', () => {
  it('TC-STOP-001/002: dừng khi listening, server chốt → nhận nốt token cuối', async () => {
    const rec = await boot({
      type: 'script',
      emit: 'onAudio',
      batches: [[{ text: 'câu cuối', is_final: true, speaker: '1', start_ms: 0, end_ms: 500 }]],
      finishOnEnd: true,
    });
    await asr!.start();
    await waitUntil(() => asr!.state === 'listening');
    asr!.pushAudio(Buffer.alloc(320)); // token về, còn nằm trong nhóm (chưa đổi speaker)
    await waitUntil(() => server.connections[0]?.audioFrames === 1);
    await asr!.stop(); // frame rỗng → finished → flush token cuối
    expect(rec.segments.map((s) => s.text)).toEqual(['câu cuối']);
    expect(asr!.state).toBe('finished');
  });

  it('TC-STOP-003/010: server im lặng quá hạn → resolve ở ~finishTimeoutMs, token pending vẫn chốt', async () => {
    // finishOnEnd:false → server KHÔNG trả finished khi nhận frame rỗng.
    const rec = await boot(
      {
        type: 'script',
        emit: 'onAudio',
        batches: [[{ text: 'đang dở', is_final: true, speaker: '1', start_ms: 0, end_ms: 300 }]],
        finishOnEnd: false,
      },
      { finishTimeoutMs: 200 },
    );
    await asr!.start();
    await waitUntil(() => asr!.state === 'listening');
    asr!.pushAudio(Buffer.alloc(320));
    await waitUntil(() => server.connections[0]?.audioFrames === 1);
    const t0 = Date.now();
    await asr!.stop();
    const dt = Date.now() - t0;
    expect(dt).toBeGreaterThanOrEqual(150); // chờ tới trần
    expect(dt).toBeLessThan(600); // nhưng resolve ≤ trần (+ dư), không treo (FR-38)
    expect(rec.segments.map((s) => s.text)).toEqual(['đang dở']); // token pending được chốt
  });

  it('TC-STOP-005: dừng khi đang connecting → resolve < 100ms', async () => {
    await boot({ type: 'silent' });
    await asr!.start();
    expect(asr!.state).toBe('connecting'); // chưa open
    const t0 = Date.now();
    await asr!.stop();
    expect(Date.now() - t0).toBeLessThan(100);
    expect(asr!.state).toBe('finished');
  });

  it('TC-STOP-006: dừng sau khi ASR chết hẳn (error) → resolve < 100ms', async () => {
    await boot({ type: 'error', errorType: 'unauthenticated' });
    await asr!.start();
    await waitUntil(() => asr!.state === 'error');
    const t0 = Date.now();
    await asr!.stop();
    expect(Date.now() - t0).toBeLessThan(100);
  });
});

describe('TC-SEC-006 — key không lọt vào log (NFR-04)', () => {
  it('gây lỗi ASR với log đầy đủ, không dòng nào chứa key', async () => {
    const KEY = 'sk-super-secret-999';
    const logs: string[] = [];
    const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;
    const orig = methods.map((m) => console[m]);
    for (const m of methods) console[m] = (...a: unknown[]): void => void logs.push(a.map(String).join(' '));
    try {
      await boot({ type: 'error', errorType: 'unauthenticated' }, { apiKey: KEY });
      await asr!.start();
      await waitUntil(() => asr!.state === 'error');
      asr!.pushAudio(Buffer.alloc(320)); // thêm hoạt động sau lỗi
    } finally {
      methods.forEach((m, i) => (console[m] = orig[i]!));
    }
    expect(logs.some((l) => l.includes(KEY))).toBe(false);
  });
});

describe('đấu nối provider ↔ segmenter', () => {
  it('token qua socket → segment; finished flush nốt (FR-07, FR-11)', async () => {
    const rec = await boot({
      type: 'script',
      emit: 'onAudio',
      batches: [[{ text: 'xin', is_final: true, speaker: '1' }], [{ text: 'chào', is_final: true, speaker: '2' }]],
      finishOnEnd: true,
    });
    await asr!.start();
    await waitUntil(() => asr!.state === 'listening');
    asr!.pushAudio(Buffer.alloc(320)); // → batch1 (spk1 "xin")
    asr!.pushAudio(Buffer.alloc(320)); // → batch2 (spk2 "chào"): đổi speaker → flush "xin"
    await waitUntil(() => rec.segments.length >= 1);
    await asr!.stop(); // gửi frame rỗng → server finished → flush "chào"
    await waitUntil(() => rec.segments.length >= 2);
    expect(rec.segments.map((s) => s.text)).toEqual(['xin', 'chào']);
    expect(asr!.state).toBe('finished');
  });

  it('timestamp của token đi nguyên qua socket vào segment (nền cho BB-5)', async () => {
    // BB-5 (cộng dồn baseMs qua reconnect) đã được phủ chính xác ở tầng segmenter
    // (TC-SEG-010). Ở đây chỉ khẳng định start_ms/end_ms từ server đi đúng vào
    // segment, không bị lớp socket làm rơi/đổi.
    const rec = await boot({
      type: 'script',
      emit: 'onAudio',
      batches: [[{ text: 'trước', is_final: true, speaker: '1', start_ms: 58000, end_ms: 60000 }]],
      finishOnEnd: true,
    });
    await asr!.start();
    await waitUntil(() => asr!.state === 'listening');
    asr!.pushAudio(Buffer.alloc(320));
    await asr!.stop(); // frame rỗng → finished → flush
    await waitUntil(() => rec.segments.length >= 1);
    expect(rec.segments[0]!.startMs).toBe(58000);
    expect(rec.segments[0]!.endMs).toBe(60000);
  });
});

describe('sau stop() không callback nào chạy (BB-4)', () => {
  it('token đến muộn sau stop bị chặn', async () => {
    const rec = await boot(
      { type: 'script', emit: 'immediate', batchDelayMs: 200, batches: [[{ text: 'muộn', is_final: true, speaker: '1' }]] },
      { finishTimeoutMs: 30 },
    );
    await asr!.start();
    await waitUntil(() => asr!.state === 'listening');
    await asr!.stop();
    const statesAfter = rec.states.length;
    await sleep(300); // token 200ms lẽ ra tới sau stop
    expect(rec.segments).toHaveLength(0);
    expect(rec.partials).toHaveLength(0);
    expect(rec.states.length).toBe(statesAfter); // không đổi state nữa
  });
});
