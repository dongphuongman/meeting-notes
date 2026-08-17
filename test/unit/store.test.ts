import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Store,
  WavWriter,
  repairWavHeader,
  type Meeting,
  type Segment,
} from '../../electron/main/store.js';

// Phase 1 — Lưu trữ. Test viết TRƯỚC code (đỏ trước, rồi mới xanh).
// Truy vết: TC-ST-001…010 (FR-08, FR-16, NFR-05).

let root: string;
let store: Store;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mn-store-'));
  store = new Store(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function meeting(overrides: Partial<Meeting> = {}): Meeting {
  return {
    id: 'm1',
    title: 'Họp thử',
    status: 'recording',
    createdAt: 1_700_000_000_000,
    durationMs: 0,
    droppedAudioMs: 0,
    speakerNames: {},
    ...overrides,
  };
}

function seg(overrides: Partial<Segment> = {}): Segment {
  return { speakerId: '1', text: 'xin chào', startMs: 0, endMs: 500, ...overrides };
}

describe('segments.jsonl (FR-08)', () => {
  it('TC-ST-002: file rỗng/thiếu → mảng rỗng, không throw', async () => {
    await store.createMeeting(meeting());
    expect(await store.readSegments('m1')).toEqual([]);
  });

  it('TC-ST-003: đúng 1 segment → trả 1 phần tử', async () => {
    await store.createMeeting(meeting());
    await store.appendSegment('m1', seg({ text: 'một' }));
    const out = await store.readSegments('m1');
    expect(out).toHaveLength(1);
    expect(out[0]!.text).toBe('một');
  });

  it('TC-ST-001: dòng JSONL cuối bị cắt → đọc các dòng trước, bỏ dòng hỏng', async () => {
    await store.createMeeting(meeting());
    await store.appendSegment('m1', seg({ text: 'a' }));
    await store.appendSegment('m1', seg({ text: 'b' }));
    // Mô phỏng crash giữa lúc ghi: nối thêm một dòng JSON bị cắt (không có '\n').
    const path = join(store.meetingDir('m1'), 'segments.jsonl');
    await writeFile(path, '{"speakerId":"1","text":"c",', { flag: 'a' });
    const out = await store.readSegments('m1');
    expect(out.map((s) => s.text)).toEqual(['a', 'b']);
  });

  it('append là append-only: mỗi segment là một dòng, thứ tự giữ nguyên', async () => {
    await store.createMeeting(meeting());
    for (let i = 0; i < 5; i++) await store.appendSegment('m1', seg({ text: String(i) }));
    const raw = await readFile(join(store.meetingDir('m1'), 'segments.jsonl'), 'utf8');
    expect(raw.trimEnd().split('\n')).toHaveLength(5);
    expect((await store.readSegments('m1')).map((s) => s.text)).toEqual(['0', '1', '2', '3', '4']);
  });
});

describe('meeting.json — đọc/ghi/atomic (FR-16, NFR-05)', () => {
  it('TC-ST-004: meeting.json hỏng → null, không throw', async () => {
    await store.createMeeting(meeting());
    await writeFile(join(store.meetingDir('m1'), 'meeting.json'), '{ hỏng nặng', 'utf8');
    expect(await store.readMeeting('m1')).toBeNull();
  });

  it('meeting không tồn tại → null', async () => {
    // Id hợp lệ về format (id thật luôn là UUID) nhưng chưa tạo → null.
    expect(await store.readMeeting('khong-co-id-nay')).toBeNull();
  });

  it('TC-ST-010: tên tiếng Việt có dấu round-trip nguyên văn', async () => {
    const title = 'Họp kế hoạch quý — nhóm Kỹ thuật';
    await store.createMeeting(meeting({ title }));
    expect((await store.readMeeting('m1'))!.title).toBe(title);
  });

  it('TC-ST-005: ghi nguyên tử — không để lại file .tmp sau khi ghi xong', async () => {
    await store.createMeeting(meeting());
    await store.writeMeeting(meeting({ durationMs: 999 }));
    const files = await (await import('node:fs/promises')).readdir(store.meetingDir('m1'));
    expect(files.some((f) => f.endsWith('.tmp'))).toBe(false);
    expect((await store.readMeeting('m1'))!.durationMs).toBe(999);
  });

  it('TC-ST-005: file .tmp lạc lõng bị bỏ qua, meeting.json cũ còn nguyên', async () => {
    await store.createMeeting(meeting({ durationMs: 42 }));
    // Mô phỏng crash giữa lúc ghi: còn lại một .tmp rác.
    await writeFile(join(store.meetingDir('m1'), 'meeting.json.tmp'), '{ nửa vời', 'utf8');
    const m = await store.readMeeting('m1');
    expect(m!.durationMs).toBe(42); // bản hoàn chỉnh không bị hỏng
  });
});

describe('danh sách & khôi phục (FR-16)', () => {
  it('TC-ST-006: findUnfinished trả đúng cuộc đang recording', async () => {
    await store.createMeeting(meeting({ id: 'a', status: 'recording' }));
    await store.createMeeting(meeting({ id: 'b', status: 'done' }));
    await store.createMeeting(meeting({ id: 'c', status: 'done' }));
    const un = await store.findUnfinished();
    expect(un.map((m) => m.id)).toEqual(['a']);
  });

  it('listMeetings bỏ qua thư mục có meeting.json hỏng, không sập danh sách', async () => {
    await store.createMeeting(meeting({ id: 'ok' }));
    await mkdir(join(root, 'meetings', 'broken'), { recursive: true });
    await writeFile(join(root, 'meetings', 'broken', 'meeting.json'), 'rác', 'utf8');
    const list = await store.listMeetings();
    expect(list.map((m) => m.id)).toEqual(['ok']);
  });

  it('listMeetings rỗng khi chưa có cuộc họp nào', async () => {
    expect(await store.listMeetings()).toEqual([]);
  });

  it('deleteMeeting xoá hẳn thư mục (QĐ-02)', async () => {
    await store.createMeeting(meeting());
    await store.deleteMeeting('m1');
    expect(await store.readMeeting('m1')).toBeNull();
  });
});

describe('audio.wav — header vá lúc dừng (FR-11, NFR-05)', () => {
  it('TC-ST-007: 16000 sample → RIFF size 32036, data size 32000, 1000 ms', async () => {
    const path = join(store.meetingDir('m1'), 'audio.wav');
    await store.createMeeting(meeting());
    const w = await WavWriter.create(path);
    await w.write(Buffer.alloc(16000 * 2)); // 16000 sample s16le
    await w.finalize();

    const buf = await readFile(path);
    expect(buf.readUInt32LE(4)).toBe(32036);
    expect(buf.readUInt32LE(40)).toBe(32000);
    // Thời lượng = dataSize / (sampleRate * channels * bytesPerSample) * 1000
    expect((32000 / (16000 * 1 * 2)) * 1000).toBe(1000);
  });

  it('TC-ST-008: WAV 0 byte audio → header hợp lệ, data size 0, mở được', async () => {
    const path = join(store.meetingDir('m1'), 'audio.wav');
    await store.createMeeting(meeting());
    const w = await WavWriter.create(path);
    await w.finalize();

    const buf = await readFile(path);
    expect(buf.length).toBe(44);
    expect(buf.toString('ascii', 0, 4)).toBe('RIFF');
    expect(buf.toString('ascii', 8, 12)).toBe('WAVE');
    expect(buf.readUInt16LE(20)).toBe(1); // PCM
    expect(buf.readUInt32LE(40)).toBe(0);
    expect(buf.readUInt32LE(4)).toBe(36);
  });

  it('TC-ST-009: crash trước khi vá header → repairWavHeader tính lại đúng', async () => {
    const path = join(store.meetingDir('m1'), 'audio.wav');
    await store.createMeeting(meeting());
    const w = await WavWriter.create(path);
    await w.write(Buffer.alloc(8000 * 2)); // 16000 byte
    await w.close(); // đóng KHÔNG vá — mô phỏng crash

    const before = await readFile(path);
    expect(before.readUInt32LE(40)).toBe(0); // header chưa vá

    await repairWavHeader(path);
    const after = await readFile(path);
    expect(after.readUInt32LE(40)).toBe(16000);
    expect(after.readUInt32LE(4)).toBe(16036);
  });

  it('bytesWritten phản ánh đúng số byte PCM đã ghi', async () => {
    const path = join(store.meetingDir('m1'), 'audio.wav');
    await store.createMeeting(meeting());
    const w = await WavWriter.create(path);
    await w.write(Buffer.alloc(320));
    await w.write(Buffer.alloc(160));
    expect(w.bytesWritten).toBe(480);
    await w.finalize();
    expect((await stat(path)).size).toBe(44 + 480);
  });
});

// S1 (bảo mật): meetingId do renderer gửi lên KHÔNG được tin. Path traversal
// biến deleteMeeting thành công cụ xoá file bất kỳ. meetingDir phải chặn.
describe('S1: chống path traversal qua meetingId', () => {
  it('deleteMeeting id traversal → throw, không xoá file ngoài meetings/', async () => {
    const sentinel = join(root, 'SENTINEL');
    await writeFile(sentinel, 'giữ lại');
    await expect(store.deleteMeeting('../SENTINEL')).rejects.toThrow(/không hợp lệ|thoát khỏi/);
    expect((await stat(sentinel)).isFile()).toBe(true); // vẫn còn
  });

  it('readMeeting / readSegments id traversal → throw', async () => {
    await expect(store.readMeeting('../../etc/hosts')).rejects.toThrow();
    await expect(store.readSegments('..')).rejects.toThrow();
  });

  it('các dạng id không an toàn đều bị chặn', () => {
    for (const bad of ['../x', 'a/b', 'a\\b', '..', '.', 'a.b', '', 'x'.repeat(65)]) {
      expect(() => store.meetingDir(bad)).toThrow();
    }
  });

  it('id UUID hợp lệ vẫn hoạt động bình thường', async () => {
    const id = '550e8400-e29b-41d4-a716-446655440000';
    await store.createMeeting(meeting({ id }));
    expect(await store.readMeeting(id)).not.toBeNull();
  });
});

// P3 (đua ghi WAV): session.pushAudio chạy fire-and-forget nên hai khối có thể
// vào write() chồng nhau. Offset phải tiến đồng bộ, không đè.
describe('P3: WavWriter ghi song song không đè offset', () => {
  it('20 write() song song → độ dài = header + tổng byte', async () => {
    const path = join(root, 'race.wav');
    const w = await WavWriter.create(path);
    const chunks = Array.from({ length: 20 }, (_, i) => Buffer.alloc(1000, i));
    await Promise.all(chunks.map((c) => w.write(c))); // bắn cùng lúc
    await w.finalize();
    expect((await stat(path)).size).toBe(44 + 20 * 1000);
    expect(w.bytesWritten).toBe(20 * 1000);
  });
});
