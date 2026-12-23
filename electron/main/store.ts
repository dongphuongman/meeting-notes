// Lớp lưu trữ: JSONL append-only cho segment, WAV cho audio, ghi nguyên tử cho
// metadata. KHÔNG phụ thuộc Electron — nhận `rootDir` tiêm vào để test được
// ngoài app (production truyền app.getPath('userData')).
//
// Vì sao thiết kế thế này (đều là chỗ v1 hỏng):
// - Segment ghi append-only từng dòng → crash cùng lắm mất đúng dòng cuối
//   (NFR-05), không phải đọc-ghi-lại toàn bộ JSON mỗi segment (O(n²), hỏng file).
// - meeting.json ghi tmp + rename → không bao giờ có trạng thái nửa vời (TC-ST-005).
// - Header WAV vá lúc dừng; nếu crash thì repairWavHeader tính lại từ độ dài file.

import {
  open,
  mkdir,
  rm,
  rename,
  readFile,
  appendFile,
  readdir,
  stat,
} from 'node:fs/promises';
import { join, dirname, resolve, sep } from 'node:path';
import type { Segment } from './asr/types.js';
import { isSafeId } from './validation.js';

// Segment là kiểu miền dùng chung, định nghĩa một lần ở asr/types.ts (nơi
// sinh ra segment). Re-export để nơi khác vẫn import được từ store.
export type { Segment };

export type MeetingStatus = 'recording' | 'stopped' | 'summarizing' | 'done' | 'error';

export interface Meeting {
  id: string;
  title: string;
  status: MeetingStatus;
  createdAt: number;
  durationMs: number;
  /** QĐ-01: tổng audio bị rớt khi ASR chết. 0 + 0 segment ⇒ được phép xoá (QĐ-02). */
  droppedAudioMs: number;
  /** {"1": "Anh Tuấn"} — áp lúc render, không dùng làm khoá. */
  speakerNames: Record<string, string>;
  summary?: string | null;
  /** QĐ-05: đổi tên người nói đánh dấu tóm tắt cũ. */
  summaryStale?: boolean;
  /** SRS-01: nhãn đã chuẩn hoá, không trùng (không phân biệt hoa thường). */
  tags?: string[];
  /** SRS-03 */
  pinned?: boolean;
}

const WAV_HEADER_SIZE = 44;

export class Store {
  /** Đuôi hàng đợi của từng cuộc họp đang có thao tác. */
  private readonly queues = new Map<string, Promise<void>>();

  constructor(private readonly rootDir: string) {}

  private meetingsRoot(): string {
    return join(this.rootDir, 'meetings');
  }

  meetingDir(id: string): string {
    // CHỐT AN NINH (S1): id do renderer gửi lên. Từ chối mọi id không an toàn để
    // chặn path traversal (`../…`) — nếu không, deleteMeeting/readMeeting thành
    // công cụ xoá/đọc file bất kỳ. isSafeId đã loại `/ \ . :`; thêm kiểm chứa
    // trong meetings/ làm lớp phòng thủ thứ hai.
    if (!isSafeId(id)) throw new Error(`Store: meetingId không hợp lệ: ${JSON.stringify(id)}`);
    const root = this.meetingsRoot();
    const dir = join(root, id);
    if (!resolve(dir).startsWith(resolve(root) + sep)) {
      throw new Error(`Store: đường dẫn thoát khỏi meetings/: ${JSON.stringify(id)}`);
    }
    return dir;
  }

  private meetingFile(id: string): string {
    return join(this.meetingDir(id), 'meeting.json');
  }

  private segmentsFile(id: string): string {
    return join(this.meetingDir(id), 'segments.jsonl');
  }

  // ── Hàng đợi theo cuộc họp (SRS-NFR-01) ─────────────────────────────────────

  /** Chạy các thao tác trên cùng một cuộc họp LẦN LƯỢT. KHÔNG vào lại được, và
   *  không được chờ mạng/LLM bên trong `task`. */
  withMeetingLock<T>(id: string, task: () => Promise<T>): Promise<T> {
    // Hạ chữ thường: hệ file macOS/Windows coi "A" và "a" là một thư mục.
    const key = String(id).toLowerCase();
    const run = (this.queues.get(key) ?? Promise.resolve()).then(task);
    // Đuôi nuốt lỗi để một lần hỏng không làm kẹt các lần sau.
    const tail: Promise<void> = run.then(
      () => undefined,
      () => undefined,
    );
    this.queues.set(key, tail);
    void tail.then(() => {
      if (this.queues.get(key) === tail) this.queues.delete(key);
    });
    return run;
  }

  /**
   * Đường DUY NHẤT để sửa một cuộc họp đã có: đọc bản mới nhất trên đĩa, để
   * `change` sửa đúng trường của nó, rồi ghi. `change` trả `false` thì không ghi.
   *
   * Không đọc được thì trả null và không tạo gì. Riêng `fallback` (phiên đang
   * ghi giữ bản trong bộ nhớ) được dùng khi file hỏng nhưng thư mục còn — thư
   * mục mất nghĩa là cuộc họp đã bị xoá, không được làm sống lại.
   */
  updateMeeting(
    id: string,
    change: (m: Meeting) => boolean | void | Promise<boolean | void>,
    fallback?: Meeting,
  ): Promise<Meeting | null> {
    return this.withMeetingLock(id, async () => {
      let m = await readJsonOrNull<Meeting>(this.meetingFile(id));
      if (!isRecord(m)) {
        if (!fallback || !(await exists(this.meetingDir(id)))) return null;
        m = { ...fallback };
      }
      if ((await change(m)) !== false) await writeJsonAtomic(this.meetingFile(id), m);
      return sanitizeMeeting(m);
    });
  }

  // ── meeting.json ────────────────────────────────────────────────────────────

  async createMeeting(m: Meeting): Promise<void> {
    await mkdir(this.meetingDir(m.id), { recursive: true });
    await writeJsonAtomic(this.meetingFile(m.id), m);
  }

  /** Ghi đè metadata một cách nguyên tử. Bản cũ còn nguyên cho tới lúc rename. */
  async writeMeeting(m: Meeting): Promise<void> {
    await mkdir(this.meetingDir(m.id), { recursive: true });
    await writeJsonAtomic(this.meetingFile(m.id), m);
  }

  /** meeting.json thiếu hoặc hỏng → null (TC-ST-004). Không làm sập danh sách. */
  async readMeeting(id: string): Promise<Meeting | null> {
    const m = await readJsonOrNull<Meeting>(this.meetingFile(id));
    return m && sanitizeMeeting(m);
  }

  async deleteMeeting(id: string): Promise<void> {
    // Qua cùng hàng đợi: cập nhật đang chờ không tạo lại cuộc họp vừa xoá.
    await this.withMeetingLock(id, () => rm(this.meetingDir(id), { recursive: true, force: true }));
  }

  /** Mọi cuộc họp, bỏ qua thư mục có meeting.json hỏng. */
  async listMeetings(): Promise<Meeting[]> {
    let entries: string[];
    try {
      entries = await readdir(this.meetingsRoot());
    } catch (err) {
      if (isNotFound(err)) return [];
      throw err;
    }
    const out: Meeting[] = [];
    for (const id of entries) {
      const m = await readJsonOrNull<Meeting>(join(this.meetingsRoot(), id, 'meeting.json'));
      if (m) out.push(sanitizeMeeting(m));
    }
    return out;
  }

  /** FR-16: cuộc họp kẹt ở 'recording' sau crash. */
  async findUnfinished(): Promise<Meeting[]> {
    return (await this.listMeetings()).filter((m) => m.status === 'recording');
  }

  // ── segments.jsonl (FR-08) ───────────────────────────────────────────────────

  /** Ghi một segment NGAY khi chốt (FR-08). Append-only, không đọc lại cả file. */
  async appendSegment(id: string, seg: Segment): Promise<void> {
    await appendFile(this.segmentsFile(id), JSON.stringify(seg) + '\n', 'utf8');
  }

  /** Đọc mọi segment. Dòng cuối bị cắt (crash) thì bỏ, không throw (TC-ST-001/002). */
  async readSegments(id: string): Promise<Segment[]> {
    let raw: string;
    try {
      raw = await readFile(this.segmentsFile(id), 'utf8');
    } catch (err) {
      if (isNotFound(err)) return [];
      throw err;
    }
    const out: Segment[] = [];
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue;
      try {
        out.push(JSON.parse(line) as Segment);
      } catch {
        // Dòng hỏng (thường là dòng cuối bị cắt do crash) — bỏ qua.
      }
    }
    return out;
  }
}

// ── WAV: ghi tăng dần, vá header lúc dừng (FR-11, NFR-05) ──────────────────────

export interface WavOptions {
  sampleRate?: number;
  channels?: number;
  bitsPerSample?: number;
}

/** Dựng header WAV 44 byte cho một dataSize cho trước. */
function buildWavHeader(dataSize: number, opts: Required<WavOptions>): Buffer {
  const { sampleRate, channels, bitsPerSample } = opts;
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const h = Buffer.alloc(WAV_HEADER_SIZE);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + dataSize, 4);
  h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(byteRate, 28);
  h.writeUInt16LE(blockAlign, 32);
  h.writeUInt16LE(bitsPerSample, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(dataSize, 40);
  return h;
}

/**
 * Ghi PCM thô vào audio.wav theo thời gian thực. Header ghi trước với size 0;
 * `finalize()` vá lại size thật. Nếu crash trước finalize, file vẫn có header
 * hợp lệ (size 0) và `repairWavHeader` tính lại được từ độ dài file.
 */
export class WavWriter {
  private handle: import('node:fs/promises').FileHandle | null;
  private written = 0;
  private readonly opts: Required<WavOptions>;

  private constructor(handle: import('node:fs/promises').FileHandle, opts: Required<WavOptions>) {
    this.handle = handle;
    this.opts = opts;
  }

  static async create(path: string, opts: WavOptions = {}): Promise<WavWriter> {
    const resolved: Required<WavOptions> = {
      sampleRate: opts.sampleRate ?? 16000,
      channels: opts.channels ?? 1,
      bitsPerSample: opts.bitsPerSample ?? 16,
    };
    await mkdir(dirname(path), { recursive: true });
    const handle = await open(path, 'w');
    await handle.write(buildWavHeader(0, resolved), 0, WAV_HEADER_SIZE, 0);
    return new WavWriter(handle, resolved);
  }

  get bytesWritten(): number {
    return this.written;
  }

  /** Nối một khối PCM. Vị trí ghi bám theo con trỏ file (sau header). */
  async write(pcm: Buffer): Promise<void> {
    if (!this.handle) throw new Error('WavWriter đã đóng.');
    // P3: tính offset và tiến `written` ĐỒNG BỘ trước await. session.pushAudio
    // chạy fire-and-forget nên hai chunk có thể vào write() chồng nhau; nếu tăng
    // `written` sau await, cả hai đọc cùng offset → ghi đè. pwrite theo vị trí
    // vào các offset khác nhau trên cùng fd là an toàn.
    const offset = WAV_HEADER_SIZE + this.written;
    this.written += pcm.length;
    await this.handle.write(pcm, 0, pcm.length, offset);
  }

  /** Vá header với size thật rồi đóng (đường dừng bình thường, FR-11). */
  async finalize(): Promise<void> {
    if (!this.handle) return;
    await this.handle.write(buildWavHeader(this.written, this.opts), 0, WAV_HEADER_SIZE, 0);
    await this.handle.sync();
    await this.handle.close();
    this.handle = null;
  }

  /** Đóng KHÔNG vá header — chỉ dùng khi mô phỏng crash trong test. */
  async close(): Promise<void> {
    if (!this.handle) return;
    await this.handle.sync();
    await this.handle.close();
    this.handle = null;
  }
}

/** Vá lại size trong header WAV dựa trên độ dài thật của file (khôi phục crash, TC-ST-009). */
export async function repairWavHeader(path: string): Promise<void> {
  const size = (await stat(path)).size;
  const dataSize = Math.max(0, size - WAV_HEADER_SIZE);
  const handle = await open(path, 'r+');
  try {
    const buf = Buffer.alloc(4);
    buf.writeUInt32LE(36 + dataSize, 0);
    await handle.write(buf, 0, 4, 4); // RIFF chunk size
    buf.writeUInt32LE(dataSize, 0);
    await handle.write(buf, 0, 4, 40); // data chunk size
    await handle.sync();
  } finally {
    await handle.close();
  }
}

// ── Tiện ích ──────────────────────────────────────────────────────────────────

// Đếm cục bộ để tên tmp là duy nhất — hai lần ghi đồng thời cùng file không
// giẫm lên tmp của nhau (an toàn kể cả khi có người viết song song ngoài dự kiến).
let tmpCounter = 0;

/** Ghi JSON nguyên tử: tmp (tên duy nhất) + fsync + rename. Bản cũ nguyên vẹn nếu crash giữa chừng. */
export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const tmp = `${path}.${process.pid}.${tmpCounter++}.tmp`;
  const data = JSON.stringify(value, null, 2);
  const handle = await open(tmp, 'w');
  try {
    await handle.writeFile(data, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(tmp, path); // rename cùng thư mục là nguyên tử trên POSIX/NTFS
}

async function readJsonOrNull<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    // Thiếu file HOẶC JSON hỏng → null. Không throw, không sập danh sách.
    return null;
  }
}

function isRecord<T>(v: T): v is NonNullable<T> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Bỏ `tags`/`pinned` sai kiểu khỏi bản TRẢ RA để nơi dùng không sập. Chỉ là
 *  bản sao trong bộ nhớ — file trên đĩa giữ nguyên. */
function sanitizeMeeting(m: Meeting): Meeting {
  if (!isRecord(m)) return m;
  const out = { ...m };
  if (out.tags !== undefined) {
    if (Array.isArray(out.tags)) out.tags = out.tags.filter((t) => typeof t === 'string');
    else delete out.tags;
  }
  if (out.pinned !== undefined && typeof out.pinned !== 'boolean') delete out.pinned;
  return out;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (err) {
    return !isNotFound(err);
  }
}

function isNotFound(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'ENOENT';
}
