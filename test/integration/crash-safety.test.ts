import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type Meeting } from '../../electron/main/store.js';

// Tiêu chí ra Phase 1: "kill process giữa lúc ghi 20 lần không lần nào hỏng dữ
// liệu" (NFR-05, TC-ST-005). Bản kill-process thật nằm ở checklist chạy tay;
// ở đây khẳng định BẤT BIẾN làm nên đảm bảo đó bằng mã thật: ghi tmp + rename
// nguyên tử → mọi lần đọc xen giữa loạt ghi luôn thấy JSON HOÀN CHỈNH, không
// bao giờ thấy trạng thái nửa vời.

let root: string;
let store: Store;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mn-crash-'));
  store = new Store(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const base: Meeting = {
  id: 'm1',
  title: 'Ghi liên tục',
  status: 'recording',
  createdAt: 1_700_000_000_000,
  durationMs: 0,
  droppedAudioMs: 0,
  speakerNames: {},
};

describe('ghi nguyên tử dưới tải (NFR-05)', () => {
  it('20 lần ghi đồng thời + đọc xen giữa: luôn đọc ra Meeting hợp lệ, không nửa vời', async () => {
    await store.createMeeting(base);

    const writes: Promise<void>[] = [];
    const reads: Promise<Meeting | null>[] = [];
    for (let i = 1; i <= 20; i++) {
      writes.push(store.writeMeeting({ ...base, durationMs: i * 1000 }));
      reads.push(store.readMeeting('m1'));
    }
    await Promise.all(writes);
    const readResults = await Promise.all(reads);

    // Không lần đọc nào trả null vì hỏng (file luôn hoàn chỉnh nhờ rename nguyên tử).
    for (const m of readResults) {
      expect(m).not.toBeNull();
      expect(typeof m!.durationMs).toBe('number');
      expect(m!.title).toBe('Ghi liên tục');
    }

    // Bản cuối cùng vẫn hợp lệ. Thứ tự hoàn tất của các lần ghi đồng thời là
    // không xác định, nên chỉ khẳng định giá trị nằm trong tập đã ghi — điều
    // quan trọng là KHÔNG BAO GIỜ nửa vời, chứ không phải bản nào thắng.
    const final = await store.readMeeting('m1');
    expect(final).not.toBeNull();
    expect(final!.durationMs % 1000).toBe(0);
    expect(final!.durationMs).toBeGreaterThanOrEqual(1000);
    expect(final!.durationMs).toBeLessThanOrEqual(20_000);
    // Không còn file .tmp sót lại sau khi mọi lần ghi hoàn tất.
    const { readdir } = await import('node:fs/promises');
    const files = await readdir(store.meetingDir('m1'));
    expect(files.filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('append segment liên tục + đọc xen giữa: mỗi lần đọc là tiền tố hợp lệ', async () => {
    await store.createMeeting(base);
    for (let i = 0; i < 20; i++) {
      await store.appendSegment('m1', { speakerId: '1', text: `s${i}`, startMs: i, endMs: i + 1 });
      const segs = await store.readSegments('m1');
      // Luôn đọc được đúng i+1 segment, không throw, không dòng hỏng giữa chừng.
      expect(segs).toHaveLength(i + 1);
      expect(segs.at(-1)!.text).toBe(`s${i}`);
    }
  });
});
