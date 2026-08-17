import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  planSummary,
  chunkSegments,
  estimateTokens,
  summarize,
  renameSpeaker,
  LLMError,
  type LLMClient,
} from '../../electron/main/summarizer.js';
import { Store, type Meeting, type Segment } from '../../electron/main/store.js';

// Phase 6 (QĐ-03) — tóm tắt map-reduce. Chạy HOÀN TOÀN với LLM giả. Không bao
// giờ trả nội dung giả: thiếu key thì báo thiếu key (bỏ hẳn mock summary v1).

const CW = 100; // context window nhỏ để dựng biên khối dễ đoán; budget = 60% = 60 token.

class FakeLLM implements LLMClient {
  calls: string[] = [];
  failAt?: number;
  failKind: 'unauthorized' | 'server_error' | 'timeout' = 'server_error';
  empty = false;
  async complete(prompt: string): Promise<string> {
    const i = this.calls.length;
    this.calls.push(prompt);
    if (this.failAt !== undefined && i === this.failAt) throw new LLMError(this.failKind);
    if (this.empty) return '';
    return `SUM${i}`;
  }
}

const seg = (text: string, speakerId = '1'): Segment => ({ speakerId, text, startMs: 0, endMs: 1 });
/** Segment với text dài `chars` ký tự → estimateTokens = ceil(chars/2) token. */
const segChars = (chars: number, speakerId = '1'): Segment => seg('x'.repeat(chars), speakerId);

let root: string;
let store: Store;

async function seedMeeting(segments: Segment[], over: Partial<Meeting> = {}): Promise<string> {
  const m: Meeting = {
    id: 'm1', title: 'Họp', status: 'stopped', createdAt: 1, durationMs: 1,
    droppedAudioMs: 0, speakerNames: {}, ...over,
  };
  await store.createMeeting(m);
  for (const s of segments) await store.appendSegment('m1', s);
  return 'm1';
}
const cachePath = (): string => join(store.meetingDir('m1'), 'summary-partials.json');

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mn-sum-'));
  store = new Store(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('ước lượng token (TC-SUM-018)', () => {
  it('bi quan 2 ký tự = 1 token, ước lượng thừa được, thiếu thì cấm', () => {
    const text = 'ạ'.repeat(1000); // tiếng Việt có dấu
    const est = estimateTokens(text);
    expect(est).toBe(500);
    // Token thật của 1000 ký tự chắc chắn < 1000; ước lượng phải ≥ token thật.
    expect(est).toBeGreaterThanOrEqual(Math.ceil(text.length / 4));
  });
});

describe('chia khối theo ranh giới segment (FR-28)', () => {
  it('TC-SUM-003: segment không bị cắt giữa chừng — mỗi segment nằm trọn một khối', () => {
    const a = segChars(80); // 40 token
    const b = segChars(80); // 40 token; 40+40 > 60 → sang khối mới
    const { chunks } = chunkSegments([a, b], CW);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toEqual([a]);
    expect(chunks[1]).toEqual([b]);
  });

  it('TC-SUM-004: một segment lớn hơn cả budget → đứng riêng một khối, không mất', () => {
    const big = segChars(400); // 200 token > 60
    const { chunks } = chunkSegments([big], CW);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toEqual([big]);
  });

  it('TC-SUM-001: transcript vừa 60% context → đúng 1 khối', () => {
    const { chunks } = chunkSegments([segChars(120)], CW); // 60 token = budget
    expect(chunks).toHaveLength(1);
  });

  it('TC-SUM-002: vượt budget 1 token → 2 khối', () => {
    const { chunks } = chunkSegments([segChars(120), segChars(2)], CW); // 60 + 1
    expect(chunks).toHaveLength(2);
  });
});

describe('trần 20 khối (FR-33, TC-SUM-005/006)', () => {
  it('TC-SUM-005: đúng 20 khối → không cắt, truncated=false', () => {
    const segs = Array.from({ length: 20 }, () => segChars(200)); // mỗi cái 1 khối
    const r = chunkSegments(segs, CW);
    expect(r.chunks).toHaveLength(20);
    expect(r.truncated).toBe(false);
    expect(r.droppedSegments).toBe(0);
  });
  it('TC-SUM-006: 21 khối → cắt còn 20, droppedSegments>0, truncated=true', () => {
    const segs = Array.from({ length: 21 }, () => segChars(200));
    const r = chunkSegments(segs, CW);
    expect(r.chunks).toHaveLength(20);
    expect(r.truncated).toBe(true);
    expect(r.droppedSegments).toBe(1);
  });
});

describe('ước lượng chi phí & xác nhận (FR-30, TC-SUM-007/008/009)', () => {
  const nChunks = (n: number): Segment[] => Array.from({ length: n }, () => segChars(200));
  it('TC-SUM-007: 5 khối → apiCalls=6 (5 map + 1 reduce), needsConfirmation=true', () => {
    const p = planSummary(nChunks(5), { contextWindow: CW });
    expect(p.chunks).toBe(5);
    expect(p.apiCalls).toBe(6);
    expect(p.needsConfirmation).toBe(true);
  });
  it('TC-SUM-008: đúng 3 khối → needsConfirmation=false', () => {
    expect(planSummary(nChunks(3), { contextWindow: CW }).needsConfirmation).toBe(false);
  });
  it('TC-SUM-009: 4 khối → needsConfirmation=true', () => {
    expect(planSummary(nChunks(4), { contextWindow: CW }).needsConfirmation).toBe(true);
  });
  it('1 khối → apiCalls=1 (không qua reduce)', () => {
    expect(planSummary([segChars(60)], { contextWindow: CW }).apiCalls).toBe(1);
  });
});

describe('chạy map-reduce với LLM giả', () => {
  it('TC-SUM-001: 1 khối → 1 lượt gọi, lưu summary', async () => {
    const id = await seedMeeting([segChars(120)]);
    const llm = new FakeLLM();
    const r = await summarize({ store, llm }, id, { hasApiKey: true, contextWindow: CW });
    expect(r.ok).toBe(true);
    expect(llm.calls).toHaveLength(1); // không reduce
    expect((await store.readMeeting(id))!.summary).toBe('SUM0');
  });

  it('TC-SUM-002: 2 khối → 3 lượt gọi (2 map + 1 reduce)', async () => {
    const id = await seedMeeting([segChars(120), segChars(120)]);
    const llm = new FakeLLM();
    await summarize({ store, llm }, id, { hasApiKey: true, contextWindow: CW });
    expect(llm.calls).toHaveLength(3);
  });

  it('TC-SUM-010: lỗi ở khối 4/6 → cache giữ 3 kết quả đầu', async () => {
    const id = await seedMeeting(Array.from({ length: 6 }, () => segChars(200)));
    const llm = new FakeLLM();
    llm.failAt = 3; // gọi thứ 4 (0-based 3) ném lỗi
    const r = await summarize({ store, llm }, id, { hasApiKey: true, contextWindow: CW });
    expect(r.ok).toBe(false);
    const cache = JSON.parse(await readFile(cachePath(), 'utf8')) as { partials: Record<string, string> };
    expect(Object.keys(cache.partials)).toHaveLength(3);
  });

  it('TC-SUM-011: thử lại chỉ chạy khối còn thiếu (3 map + 1 reduce)', async () => {
    const id = await seedMeeting(Array.from({ length: 6 }, () => segChars(200)));
    const failing = new FakeLLM();
    failing.failAt = 3;
    await summarize({ store, llm: failing }, id, { hasApiKey: true, contextWindow: CW });
    // Thử lại với LLM mới để đếm đúng số lượt lần hai.
    const retry = new FakeLLM();
    const r = await summarize({ store, llm: retry }, id, { hasApiKey: true, contextWindow: CW });
    expect(r.ok).toBe(true);
    expect(retry.calls).toHaveLength(4); // 3 map còn thiếu + 1 reduce, KHÔNG gọi lại 3 khối đầu
  });

  it('TC-SUM-012: xong thì xoá cache summary-partials.json', async () => {
    const id = await seedMeeting([segChars(120), segChars(120)]);
    await summarize({ store, llm: new FakeLLM() }, id, { hasApiKey: true, contextWindow: CW });
    await expect(stat(cachePath())).rejects.toThrow();
  });

  it('TC-SUM-019: tiến độ mapping 1/6…6/6 rồi reducing 1/1', async () => {
    const id = await seedMeeting(Array.from({ length: 6 }, () => segChars(200)));
    const events: string[] = [];
    await summarize({ store, llm: new FakeLLM() }, id, {
      hasApiKey: true,
      contextWindow: CW,
      onProgress: (p) => events.push(`${p.phase} ${p.index}/${p.total}`),
    });
    expect(events).toEqual([
      'mapping 1/6', 'mapping 2/6', 'mapping 3/6', 'mapping 4/6', 'mapping 5/6', 'mapping 6/6',
      'reducing 1/1',
    ]);
  });

  it('tóm tắt theo ngôn ngữ UI: mặc định (vi) → prompt tiếng Việt', async () => {
    const id = await seedMeeting([segChars(120)]);
    const llm = new FakeLLM();
    await summarize({ store, llm }, id, { hasApiKey: true, contextWindow: CW });
    expect(llm.calls[0]).toContain('bằng tiếng Việt');
    expect(llm.calls[0]).not.toContain('in English');
  });

  it('tóm tắt theo ngôn ngữ UI: en → prompt tiếng Anh (map + reduce)', async () => {
    const id = await seedMeeting([segChars(200), segChars(200)]); // 2 khối → có reduce
    const llm = new FakeLLM();
    await summarize({ store, llm }, id, { hasApiKey: true, contextWindow: CW, language: 'en' });
    expect(llm.calls[0]).toContain('in English'); // map
    expect(llm.calls.at(-1)).toContain('in English'); // reduce
    expect(llm.calls.every((c) => !c.includes('bằng tiếng Việt'))).toBe(true);
  });

  it('TC-SUM-020: tên người nói đã đổi đi vào prompt, không còn "Người nói 1"', async () => {
    const id = await seedMeeting([segChars(120, '1')], { speakerNames: { '1': 'Anh Tuấn' } });
    const llm = new FakeLLM();
    await summarize({ store, llm }, id, { hasApiKey: true, contextWindow: CW });
    expect(llm.calls[0]).toContain('Anh Tuấn');
    expect(llm.calls[0]).not.toContain('Người nói 1');
  });
});

describe('lỗi — không trả nội dung giả (QĐ-03)', () => {
  it('TC-SUM-014: thiếu API key → báo thiếu key, KHÔNG gọi LLM, không nội dung giả', async () => {
    const id = await seedMeeting([segChars(120)]);
    const llm = new FakeLLM();
    const r = await summarize({ store, llm }, id, { hasApiKey: false, contextWindow: CW });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.kind).toBe('no_key');
      expect(r.error.message).toContain('Chưa cấu hình API key');
    }
    expect(llm.calls).toHaveLength(0);
    expect((await store.readMeeting(id))!.summary).toBeUndefined();
  });

  it('TC-SUM-015: sai API key (401) → thông báo đúng', async () => {
    const id = await seedMeeting([segChars(120)]);
    const llm = new FakeLLM();
    llm.failAt = 0;
    llm.failKind = 'unauthorized';
    const r = await summarize({ store, llm }, id, { hasApiKey: true, contextWindow: CW });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toBe('API key tóm tắt không hợp lệ. Kiểm tra lại trong Cài đặt.');
  });

  it('TC-SUM-016: quá thời gian chờ → báo timeout', async () => {
    const id = await seedMeeting([segChars(120)]);
    const llm = new FakeLLM();
    llm.failAt = 0;
    llm.failKind = 'timeout';
    const r = await summarize({ store, llm }, id, { hasApiKey: true, contextWindow: CW });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe('timeout');
  });

  it('TC-SUM-017: mô hình trả rỗng → lỗi rõ, KHÔNG lưu tóm tắt rỗng', async () => {
    const id = await seedMeeting([segChars(120)]);
    const llm = new FakeLLM();
    llm.empty = true;
    const r = await summarize({ store, llm }, id, { hasApiKey: true, contextWindow: CW });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe('empty');
    expect((await store.readMeeting(id))!.summary).toBeUndefined();
  });

  it('TC-SUM-013: lỗi máy chủ giữa chừng → summary KHÔNG bị ghi, cache còn để thử lại', async () => {
    const id = await seedMeeting(Array.from({ length: 4 }, () => segChars(200)));
    const llm = new FakeLLM();
    llm.failAt = 2;
    const r = await summarize({ store, llm }, id, { hasApiKey: true, contextWindow: CW });
    expect(r.ok).toBe(false);
    expect((await store.readMeeting(id))!.summary).toBeUndefined();
    await expect(stat(cachePath())).resolves.toBeTruthy(); // cache giữ để retry
  });

  it('transcript rỗng → báo chưa có nội dung, không gọi LLM', async () => {
    const id = await seedMeeting([]);
    const llm = new FakeLLM();
    const r = await summarize({ store, llm }, id, { hasApiKey: true, contextWindow: CW });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe('no_content');
    expect(llm.calls).toHaveLength(0);
  });
});

describe('đổi tên rồi tạo lại — cache KHÔNG mang tên cũ (TC-REN-004, FR-42)', () => {
  it('mọi khối khi tạo lại đều dùng tên MỚI, không còn "Người nói 1"', async () => {
    const id = await seedMeeting([segChars(200, '1'), segChars(200, '1'), segChars(200, '1')]);
    // Lần 1 tóm tắt THẤT BẠI giữa chừng → cache còn partial của khối đầu (ngữ cảnh tên cũ).
    const first = new FakeLLM();
    first.failAt = 1;
    await summarize({ store, llm: first }, id, { hasApiKey: true, contextWindow: CW });

    // Đổi tên "1" → "Anh Tuấn": phải XOÁ cache (nếu không, khối cũ mang tên cũ sẽ được tái dùng).
    await renameSpeaker({ store }, id, '1', 'Anh Tuấn');

    // Tạo lại với LLM mới: vì cache đã xoá, TẤT CẢ khối chạy lại với tên mới.
    const retry = new FakeLLM();
    const r = await summarize({ store, llm: retry }, id, { hasApiKey: true, contextWindow: CW });
    expect(r.ok).toBe(true);
    expect(retry.calls).toHaveLength(4); // 3 map (chạy lại HẾT) + 1 reduce
    const mapCalls = retry.calls.slice(0, 3);
    for (const prompt of mapCalls) {
      expect(prompt).toContain('Anh Tuấn');
      expect(prompt).not.toContain('Người nói 1');
    }
  });
});
