import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session, type SessionEvent } from '../../electron/main/session.js';
import { Store, WavWriter, type Segment } from '../../electron/main/store.js';
import type { ASRCallbacks, ASRProvider, ASRState } from '../../electron/main/asr/types.js';

// Phase 3 — điều phối phiên. Dùng Store + WavWriter THẬT (ghi ra thư mục tạm) và
// một ASR giả điều khiển được, để phủ: bảng quyết định 2.4, BB-1 (audio vào WAV
// kể cả khi ASR chết), segment persist ngay khi chốt, nhịp cập nhật durationMs,
// đếm droppedAudioMs (QĐ-01), dừng (QĐ-04), xoá cuộc họp rỗng (QĐ-02).

// ASR giả: điều khiển listening, phát segment/partial, chết, và flush khi stop.
class FakeASR implements ASRProvider {
  state: ASRState = 'idle';
  listening = false;
  pendingOnStop: Segment[] = [];
  constructor(private readonly cb: ASRCallbacks) {}
  async start(): Promise<void> {
    this.state = 'connecting';
  }
  setListening(v: boolean): void {
    this.listening = v;
    this.state = v ? 'listening' : 'reconnecting';
    this.cb.onStateChange?.(this.state);
  }
  pushAudio(pcm: Buffer): void {
    if (!this.listening) this.cb.onDroppedAudio?.(pcm.length); // ASR không nhận → dropped
  }
  emitSegment(seg: Segment): void {
    this.cb.onSegment?.(seg);
  }
  emitPartial(text: string, speakerId: string): void {
    this.cb.onPartial?.(text, speakerId);
  }
  die(): void {
    this.listening = false;
    this.state = 'error';
    this.cb.onError?.({ message: 'Mất kết nối, audio vẫn được lưu.', recoverable: false });
    this.cb.onStateChange?.('error');
  }
  async stop(): Promise<void> {
    for (const s of this.pendingOnStop) this.cb.onSegment?.(s); // flush token cuối (TC-STOP-007)
    this.pendingOnStop = [];
    this.state = 'finished';
  }
}

let root: string;
let store: Store;
let fakeAsr: FakeASR | undefined;
let clock = 0;
const events: SessionEvent[] = [];

function makeSession(): Session {
  return new Session({
    store,
    createAsr: (_apiKey, cb) => {
      fakeAsr = new FakeASR(cb);
      return fakeAsr;
    },
    createWav: (path) => WavWriter.create(path),
    now: () => clock,
    newId: () => 'meeting-1',
    sampleRate: 16000,
    tickMs: 30000,
    onEvent: (e) => events.push(e),
  });
}

const seg = (o: Partial<Segment> = {}): Segment => ({ speakerId: '1', text: 'xin chào', startMs: 0, endMs: 500, ...o });
// 100 ms audio PCM s16le 16 kHz = 16000*2*0.1 = 3200 byte.
const chunk100ms = (): Buffer => Buffer.alloc(3200);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mn-session-'));
  store = new Store(root);
  fakeAsr = undefined;
  clock = 1_000_000;
  events.length = 0;
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('bảng quyết định bắt đầu ghi (mục 2.4, 5 nhánh)', () => {
  it('R1: đủ điều kiện → bắt đầu ghi, tạo meeting status recording', async () => {
    const s = makeSession();
    const out = await s.start({ apiKey: 'k', hasMicPermission: true });
    expect(out).toEqual({ ok: true, meetingId: 'meeting-1' });
    expect((await store.readMeeting('meeting-1'))!.status).toBe('recording');
    await s.stop();
  });

  it('R2: thiếu API key → chặn (no_api_key), KHÔNG tạo meeting/WAV rác (TC-Q1-010)', async () => {
    const s = makeSession();
    const out = await s.start({ apiKey: null, hasMicPermission: true });
    expect(out).toEqual({ ok: false, reason: 'no_api_key' });
    expect(await store.listMeetings()).toEqual([]);
    await expect(stat(join(store.meetingDir('meeting-1'), 'audio.wav'))).rejects.toThrow();
  });

  it('R3: thiếu quyền micro → chặn (no_mic), không tạo phiên', async () => {
    const s = makeSession();
    const out = await s.start({ apiKey: 'k', hasMicPermission: false });
    expect(out).toEqual({ ok: false, reason: 'no_mic' });
    expect(await store.listMeetings()).toEqual([]);
  });

  it('R4: không kết nối được Soniox vẫn ghi audio (ASR báo lỗi async, status vẫn recording)', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    fakeAsr!.die(); // Soniox không kết nối được ngay
    await s.pushAudio(chunk100ms());
    expect(s.status).toBe('recording'); // vẫn ghi (QĐ-01)
    const size = (await stat(join(store.meetingDir('meeting-1'), 'audio.wav'))).size;
    expect(size).toBe(44 + 3200); // audio vẫn vào WAV
    await s.stop();
  });

  it('R5: đang có phiên chạy → từ chối (busy), giữ nguyên phiên cũ', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    const out = await s.start({ apiKey: 'k', hasMicPermission: true });
    expect(out).toEqual({ ok: false, reason: 'busy' });
    expect(s.currentMeetingId).toBe('meeting-1'); // phiên cũ nguyên vẹn
    await s.stop();
  });
});

describe('BB-1 — audio vào WAV kể cả khi ASR chết', () => {
  it('TC-Q1-001/002: ASR chết hẳn vẫn ghi WAV; dừng ra stopped (không error), đếm dropped', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    fakeAsr!.setListening(true);
    await s.pushAudio(chunk100ms()); // đang listening → không dropped
    fakeAsr!.die(); // ASR chết
    for (let i = 0; i < 5; i++) await s.pushAudio(chunk100ms()); // 500 ms bị dropped
    expect(s.status).toBe('recording'); // TC-Q1-001: ASR chết KHÔNG dừng ghi âm
    const size = (await stat(join(store.meetingDir('meeting-1'), 'audio.wav'))).size;
    expect(size).toBe(44 + 3200 * 6); // đủ 6 khối trong WAV
    const m = await s.stop();
    expect(m!.status).toBe('stopped'); // TC-Q1-002: stopped chứ không error
    expect(m!.droppedAudioMs).toBe(500); // 5 khối 100 ms mất mạng
  });

  it('TC-Q1-005: phiên sạch → droppedAudioMs = 0', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    fakeAsr!.setListening(true);
    for (let i = 0; i < 3; i++) await s.pushAudio(chunk100ms());
    fakeAsr!.pendingOnStop = [seg()]; // có segment để không bị xoá
    const m = await s.stop();
    expect(m!.droppedAudioMs).toBe(0);
  });
});

describe('segment persist ngay khi chốt (FR-08) — mắt xích v1 đứt', () => {
  it('mỗi segment onSegment được ghi ngay vào segments.jsonl', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    fakeAsr!.setListening(true);
    fakeAsr!.emitSegment(seg({ text: 'một', startMs: 0, endMs: 100 }));
    fakeAsr!.emitSegment(seg({ text: 'hai', startMs: 100, endMs: 200 }));
    // Đọc lại NGAY khi chưa dừng — phải đã có trên đĩa (không chờ nhịp 30 s).
    await s.flushPersist();
    const onDisk = await store.readSegments('meeting-1');
    expect(onDisk.map((x) => x.text)).toEqual(['một', 'hai']);
    await s.stop();
  });

  it('emitPartial KHÔNG persist (chỉ segment mới ghi đĩa)', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    fakeAsr!.setListening(true);
    fakeAsr!.emitPartial('đang gõ', '1');
    await s.flushPersist();
    expect(await store.readSegments('meeting-1')).toEqual([]);
    expect(events.some((e) => e.type === 'partial')).toBe(true);
    fakeAsr!.pendingOnStop = [seg()];
    await s.stop();
  });
});

describe('nhịp cập nhật durationMs', () => {
  it('updateDuration ghi lại thời lượng theo đồng hồ', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    clock += 90_000; // 90 s trôi qua
    await s.updateDuration();
    expect((await store.readMeeting('meeting-1'))!.durationMs).toBe(90_000);
    await s.stop();
  });
});

describe('dừng phiên (QĐ-04)', () => {
  it('TC-STOP-007: token final pending lúc dừng vẫn vào segments.jsonl', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    fakeAsr!.setListening(true);
    fakeAsr!.pendingOnStop = [seg({ text: 'a' }), seg({ text: 'b' }), seg({ text: 'c' })];
    await s.stop();
    expect((await store.readSegments('meeting-1')).map((x) => x.text)).toEqual(['a', 'b', 'c']);
  });

  it('TC-STOP-009: dừng hai lần → lần hai không lỗi, không nhân đôi segment', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    fakeAsr!.setListening(true);
    fakeAsr!.pendingOnStop = [seg({ text: 'x' })];
    const m1 = await s.stop();
    const m2 = await s.stop(); // idempotent
    expect(m2).toEqual(m1);
    expect(await store.readSegments('meeting-1')).toHaveLength(1);
  });

  it('WAV được vá header lúc dừng (data size đúng)', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    fakeAsr!.setListening(true);
    await s.pushAudio(Buffer.alloc(16000 * 2)); // 1 s
    fakeAsr!.pendingOnStop = [seg()];
    await s.stop();
    const buf = await readFile(join(store.meetingDir('meeting-1'), 'audio.wav'));
    expect(buf.readUInt32LE(40)).toBe(32000); // header đã vá
  });
});

describe('xoá cuộc họp rỗng (QĐ-02)', () => {
  it('TC-Q2-001: rỗng thật (0 segment, 0 dropped) → xoá, stop() trả null', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    fakeAsr!.setListening(true);
    await s.pushAudio(chunk100ms()); // im lặng, ASR sống suốt
    const m = await s.stop();
    expect(m).toBeNull();
    expect(await store.readMeeting('meeting-1')).toBeNull();
    // TC-Q2-006: xoá sạch, không còn file .tmp
    await expect(stat(store.meetingDir('meeting-1'))).rejects.toThrow();
  });

  it('TC-Q2-002: ASR chết, 0 segment nhưng dropped>0 → GIỮ', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    fakeAsr!.die();
    await s.pushAudio(chunk100ms());
    const m = await s.stop();
    expect(m).not.toBeNull();
    expect(m!.droppedAudioMs).toBeGreaterThan(0);
    expect((await store.readMeeting('meeting-1'))!.status).toBe('stopped');
  });

  it('TC-Q2-004: đúng 1 segment → KHÔNG xoá', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    fakeAsr!.setListening(true);
    fakeAsr!.pendingOnStop = [seg()];
    const m = await s.stop();
    expect(m).not.toBeNull();
    expect(await store.readSegments('meeting-1')).toHaveLength(1);
  });

  it('TC-Q2-005: droppedAudioMs > 0 (một khối) → KHÔNG xoá', async () => {
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    fakeAsr!.die();
    await s.pushAudio(chunk100ms()); // đúng 1 khối bị mất
    const m = await s.stop();
    expect(m).not.toBeNull();
  });

  it('TC-Q2-011: xoá cuộc rỗng không đụng cuộc khác', async () => {
    // Cuộc họp khác đã tồn tại.
    await store.createMeeting({
      id: 'keep', title: 'Giữ lại', status: 'done', createdAt: 1, durationMs: 1000,
      droppedAudioMs: 0, speakerNames: {},
    });
    const s = makeSession();
    await s.start({ apiKey: 'k', hasMicPermission: true });
    fakeAsr!.setListening(true);
    await s.pushAudio(chunk100ms());
    await s.stop(); // cuộc rỗng bị xoá
    expect(await store.readMeeting('keep')).not.toBeNull();
    expect((await store.listMeetings()).map((m) => m.id)).toEqual(['keep']);
  });
});
