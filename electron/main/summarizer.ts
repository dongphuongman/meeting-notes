// Tóm tắt map-reduce (QĐ-03) + đổi tên người nói (QĐ-05). Chạy hoàn toàn với LLM
// tiêm vào (fake trong test, thật ở ipc). KHÔNG BAO GIỜ trả nội dung giả — thiếu
// key thì báo thiếu key (bỏ hẳn mock summary của v1).
//
// Ba cột sống của thiết kế:
//  - Chia khối theo ranh giới segment, không cắt giữa lời một người (FR-28).
//  - Ước lượng token bi quan (2 ký tự = 1 token) — thừa chỉ tốn 1 lượt, thiếu
//    thì hỏng cả lượt (FR-29).
//  - Cache theo khối: lỗi ở lượt 9/10 không phải làm lại từ đầu (FR-31).

import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic, type Store, type Meeting, type Segment } from './store.js';
import { applyEvent } from './session.js';
import { validateSpeakerName, validateMeetingTitle, isSafeId } from './validation.js';

// ── Ước lượng & chia khối ─────────────────────────────────────────────────────

/** Ước lượng token bi quan: 2 ký tự = 1 token (tiếng Việt có dấu tốn token hơn). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 2);
}

export interface ChunkResult {
  chunks: Segment[][];
  truncated: boolean;
  droppedSegments: number;
}

const CONTEXT_WINDOW_DEFAULT = 8000;
const MAX_CHUNKS_DEFAULT = 20;

/** Chia segment thành khối ≤ 60% context; segment lớn hơn budget đứng riêng một
 *  khối (không bao giờ cắt). Vượt trần thì cắt và đếm segment bị bỏ. */
export function chunkSegments(
  segments: Segment[],
  contextWindow = CONTEXT_WINDOW_DEFAULT,
  maxChunks = MAX_CHUNKS_DEFAULT,
): ChunkResult {
  const budget = Math.floor(contextWindow * 0.6);
  const chunks: Segment[][] = [];
  let cur: Segment[] = [];
  let curTokens = 0;
  for (const s of segments) {
    const tk = estimateTokens(s.text);
    if (cur.length > 0 && curTokens + tk > budget) {
      chunks.push(cur);
      cur = [];
      curTokens = 0;
    }
    cur.push(s);
    curTokens += tk;
  }
  if (cur.length > 0) chunks.push(cur);

  let truncated = false;
  let droppedSegments = 0;
  if (chunks.length > maxChunks) {
    droppedSegments = chunks.slice(maxChunks).reduce((n, c) => n + c.length, 0);
    chunks.length = maxChunks;
    truncated = true;
  }
  return { chunks, truncated, droppedSegments };
}

export interface SummaryPlan {
  chunks: number;
  apiCalls: number;
  needsConfirmation: boolean;
  truncated: boolean;
  droppedSegments: number;
  estimatedTokens: number;
}

/** Ước lượng trước khi chạy: số khối, số lượt gọi, có cần hỏi xác nhận không. */
export function planSummary(
  segments: Segment[],
  opts: { contextWindow?: number; maxChunks?: number } = {},
): SummaryPlan {
  const { chunks, truncated, droppedSegments } = chunkSegments(
    segments,
    opts.contextWindow ?? CONTEXT_WINDOW_DEFAULT,
    opts.maxChunks ?? MAX_CHUNKS_DEFAULT,
  );
  const n = chunks.length;
  const apiCalls = n === 0 ? 0 : n === 1 ? 1 : n + 1; // 1 khối không qua reduce
  return {
    chunks: n,
    apiCalls,
    needsConfirmation: n > 3, // FR-30: trên 3 lượt map thì hỏi trước
    truncated,
    droppedSegments,
    estimatedTokens: segments.reduce((t, s) => t + estimateTokens(s.text), 0),
  };
}

// ── LLM ───────────────────────────────────────────────────────────────────────

export interface LLMClient {
  complete(prompt: string): Promise<string>;
}

export type LLMErrorKind = 'unauthorized' | 'server_error' | 'timeout';
export class LLMError extends Error {
  constructor(
    public readonly kind: LLMErrorKind,
    message?: string,
  ) {
    super(message ?? kind);
    this.name = 'LLMError';
  }
}

// ── Tóm tắt ───────────────────────────────────────────────────────────────────

export type SummaryErrorKind = 'no_key' | 'no_content' | 'unauthorized' | 'server_error' | 'timeout' | 'empty';

const ERROR_MESSAGES: Record<SummaryErrorKind, string> = {
  no_key: 'Chưa cấu hình API key. Mở Cài đặt để nhập.',
  no_content: 'Chưa có nội dung để tóm tắt.',
  unauthorized: 'API key tóm tắt không hợp lệ. Kiểm tra lại trong Cài đặt.',
  server_error: 'Máy chủ tóm tắt gặp lỗi. Thử lại sau.',
  timeout: 'Tóm tắt quá thời gian chờ. Thử lại.',
  empty: 'Mô hình trả về nội dung rỗng. Chưa lưu tóm tắt.',
};

export type SummarizeResult =
  | { ok: true; summary: string; truncated: boolean; droppedSegments: number }
  | { ok: false; error: { kind: SummaryErrorKind; message: string } };

export interface SummarizeDeps {
  store: Store;
  llm: LLMClient;
}

/** Ngôn ngữ bản tóm tắt — theo ngôn ngữ UI đang chọn. */
export type SummaryLang = 'vi' | 'en';

export interface SummarizeOptions {
  hasApiKey: boolean;
  contextWindow?: number;
  maxChunks?: number;
  /** Sinh tóm tắt bằng ngôn ngữ này (mặc định 'vi'). */
  language?: SummaryLang;
  onProgress?: (p: { phase: 'mapping' | 'reducing'; index: number; total: number }) => void;
}

interface Cache {
  partials: Record<string, string>;
}

function speakerName(names: Record<string, string>, id: string): string {
  return names[id] ?? `Người nói ${id}`;
}

// Prompt theo ngôn ngữ UI (FR-18). Câu lệnh ép LLM trả về đúng ngôn ngữ đó.
const PROMPTS: Record<SummaryLang, { map: (body: string) => string; reduce: (joined: string) => string }> = {
  vi: {
    map: (body) => `Tóm tắt đoạn hội thoại cuộc họp sau bằng tiếng Việt, giữ ý chính và người nói:\n\n${body}`,
    reduce: (joined) =>
      `Gộp các tóm tắt cục bộ sau thành một bản tóm tắt cuộc họp mạch lạc bằng tiếng Việt:\n\n${joined}`,
  },
  en: {
    map: (body) => `Summarize the following meeting conversation in English, keeping the key points and speakers:\n\n${body}`,
    reduce: (joined) => `Merge the following partial summaries into one coherent meeting summary in English:\n\n${joined}`,
  },
};

function mapPrompt(chunk: Segment[], names: Record<string, string>, lang: SummaryLang): string {
  const body = chunk.map((s) => `${speakerName(names, s.speakerId)}: ${s.text}`).join('\n');
  return PROMPTS[lang].map(body);
}

function reducePrompt(partials: string[], lang: SummaryLang): string {
  return PROMPTS[lang].reduce(partials.join('\n---\n'));
}

function cacheFile(store: Store, meetingId: string): string {
  return join(store.meetingDir(meetingId), 'summary-partials.json');
}

async function loadCache(store: Store, meetingId: string): Promise<Cache> {
  try {
    const parsed = JSON.parse(await readFile(cacheFile(store, meetingId), 'utf8')) as Partial<Cache>;
    return { partials: parsed.partials ?? {} };
  } catch {
    return { partials: {} };
  }
}

/** Ghi cache khối đã xong. Cuộc họp đã xoá thì thôi; tên người nói đã đổi giữa
 *  chừng thì XOÁ cache, vì các khối này nhúng tên cũ (FR-42). */
async function saveCache(
  store: Store,
  meetingId: string,
  cache: Cache,
  usedNames: Record<string, string>,
): Promise<void> {
  await store.withMeetingLock(meetingId, async () => {
    const latest = await store.readMeeting(meetingId);
    if (!latest) return;
    if (sameNames(latest.speakerNames, usedNames)) await writeJsonAtomic(cacheFile(store, meetingId), cache);
    else await rm(cacheFile(store, meetingId), { force: true });
  });
}

function sameNames(a: Record<string, string> = {}, b: Record<string, string> = {}): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

// ── Trạng thái quanh lượt tóm tắt ─────────────────────────────────────────────
// Tách khỏi nhau để KHÔNG giữ khoá trong lúc chờ LLM.

/** Chuyển sang 'summarizing' nếu hợp lệ. Trả null khi không có cuộc họp. */
export function beginSummary(store: Store, meetingId: string): Promise<Meeting | null> {
  return store.updateMeeting(meetingId, (m) => {
    const next = applyEvent(m.status, 'summarize');
    if (next === 'invalid') return false;
    m.status = next;
    return true;
  });
}

/** FR-34: xong thì 'done', lỗi thì lùi về 'stopped'. Chỉ đổi khi đĩa đang là
 *  'summarizing' — không đè trạng thái của thao tác khác (vd đang ghi). */
export async function endSummary(store: Store, meetingId: string, ok: boolean): Promise<void> {
  await store.updateMeeting(meetingId, (m) => {
    if (m.status !== 'summarizing') return false;
    const next = applyEvent(m.status, ok ? 'summary_done' : 'summary_fail');
    if (next === 'invalid') return false;
    m.status = next;
    return true;
  });
}

const err = (kind: SummaryErrorKind): SummarizeResult => ({ ok: false, error: { kind, message: ERROR_MESSAGES[kind] } });

/** Chạy map-reduce. Trả kết quả; KHÔNG tự đổi status (ipc lo summarizing↔done/stopped). */
export async function summarize(
  deps: SummarizeDeps,
  meetingId: string,
  opts: SummarizeOptions,
): Promise<SummarizeResult> {
  if (!opts.hasApiKey) return err('no_key'); // báo thiếu key, KHÔNG gọi LLM

  const meeting = await deps.store.readMeeting(meetingId);
  if (!meeting) return err('no_content');
  const segments = await deps.store.readSegments(meetingId);
  if (segments.length === 0) return err('no_content');

  const { chunks, truncated, droppedSegments } = chunkSegments(
    segments,
    opts.contextWindow ?? CONTEXT_WINDOW_DEFAULT,
    opts.maxChunks ?? MAX_CHUNKS_DEFAULT,
  );
  const total = chunks.length;
  const lang: SummaryLang = opts.language ?? 'vi';
  const cache = await loadCache(deps.store, meetingId);

  // MAP — bỏ qua khối đã có trong cache (thử lại chỉ chạy khối còn thiếu).
  for (let i = 0; i < total; i++) {
    if (cache.partials[String(i)] !== undefined) continue;
    opts.onProgress?.({ phase: 'mapping', index: i + 1, total });
    let out: string;
    try {
      out = await deps.llm.complete(mapPrompt(chunks[i]!, meeting.speakerNames, lang));
    } catch (e) {
      if (e instanceof LLMError) {
        await saveCache(deps.store, meetingId, cache, meeting.speakerNames); // giữ khối đã xong
        return err(e.kind);
      }
      throw e;
    }
    if (out.trim() === '') {
      await saveCache(deps.store, meetingId, cache, meeting.speakerNames);
      return err('empty'); // không lưu tóm tắt rỗng
    }
    cache.partials[String(i)] = out;
    await saveCache(deps.store, meetingId, cache, meeting.speakerNames);
  }

  // REDUCE — 1 khối thì không cần gộp.
  const partials = Array.from({ length: total }, (_, i) => cache.partials[String(i)]!);
  let summary: string;
  if (total === 1) {
    summary = partials[0]!;
  } else {
    opts.onProgress?.({ phase: 'reducing', index: 1, total: 1 });
    try {
      summary = await deps.llm.complete(reducePrompt(partials, lang));
    } catch (e) {
      if (e instanceof LLMError) {
        await saveCache(deps.store, meetingId, cache, meeting.speakerNames);
        return err(e.kind);
      }
      throw e;
    }
    if (summary.trim() === '') {
      await saveCache(deps.store, meetingId, cache, meeting.speakerNames);
      return err('empty');
    }
  }

  const saved = await deps.store.updateMeeting(meetingId, async (latest) => {
    latest.summary = summary;
    // Tạo lại thành công thì hết cũ (FR-43), trừ khi tên người nói đã đổi trong
    // lúc chờ LLM — tóm tắt này dùng tên cũ (QĐ-05).
    latest.summaryStale = !sameNames(latest.speakerNames, meeting.speakerNames);
    await rm(cacheFile(deps.store, meetingId), { force: true }); // xong thì xoá cache (TC-SUM-012)
  });
  if (!saved) return err('no_content'); // bị xoá trong lúc tóm tắt
  return { ok: true, summary, truncated, droppedSegments };
}

// ── Đổi tên người nói (QĐ-05) ─────────────────────────────────────────────────

export interface RenameDeps {
  store: Store;
}
export type RenameResult = { ok: true; meeting: Meeting } | { ok: false; message: string };

/** Đổi tên người nói: đánh dấu tóm tắt cũ (nếu có) và XOÁ cache map-reduce.
 *  KHÔNG tự sinh lại tóm tắt (QĐ-05). Cache chứa tên cũ đã nhúng sẵn nên bắt
 *  buộc xoá — nếu không, "Tạo lại" sẽ dựng tóm tắt mang tên cũ (FR-42, bug ngầm). */
export async function renameSpeaker(
  deps: RenameDeps,
  meetingId: string,
  speakerId: string,
  rawName: string,
): Promise<RenameResult> {
  const v = validateSpeakerName(rawName);
  if (!v.ok) return { ok: false, message: v.message };
  // S4: speakerId do renderer gửi lên, dùng làm khoá speakerNames — chặn giá trị lạ.
  if (!isSafeId(speakerId)) return { ok: false, message: 'Mã người nói không hợp lệ.' };

  const meeting = await deps.store.updateMeeting(meetingId, async (m) => {
    m.speakerNames = { ...m.speakerNames, [speakerId]: v.value };
    if (m.summary) m.summaryStale = true; // FR-39: có tóm tắt thì đánh dấu cũ
    await rm(cacheFile(deps.store, meetingId), { force: true }); // FR-42
  });
  if (!meeting) return { ok: false, message: 'Không tìm thấy cuộc họp.' };
  return { ok: true, meeting };
}

/** Đổi tên cuộc họp (FR-19). Chuẩn hoá + giới hạn 200 ký tự (QĐ-06). Không đụng
 *  tóm tắt/cache — chỉ là nhãn tiêu đề. */
export async function renameMeeting(deps: RenameDeps, meetingId: string, rawTitle: string): Promise<RenameResult> {
  const v = validateMeetingTitle(rawTitle);
  if (!v.ok) return { ok: false, message: v.message };
  const meeting = await deps.store.updateMeeting(meetingId, (m) => {
    m.title = v.value;
  });
  if (!meeting) return { ok: false, message: 'Không tìm thấy cuộc họp.' };
  return { ok: true, meeting };
}
