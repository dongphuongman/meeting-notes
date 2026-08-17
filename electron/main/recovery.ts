// Khôi phục sau crash (FR-16). App thoát đột ngột khi đang ghi → cuộc họp kẹt ở
// status 'recording' và audio.wav chưa vá header. Lúc khởi động:
//  1. Quét các cuộc kẹt.
//  2. Xoá rác (0 segment VÀ WAV < 5 giây — crash ngay sau khi bấm Bắt đầu).
//  3. Vá header WAV cho các cuộc đáng giữ, rồi hỏi người dùng khôi phục hay bỏ.
//
// Quy tắc giữ khác QĐ-02 lúc stop: sau crash không tin được droppedAudioMs, nên
// dùng NGƯỠNG THỜI LƯỢNG WAV (TC-Q2-007/008). Transcript nguyên vẹn nhờ JSONL
// append-only (cùng lắm hỏng dòng cuối, bị bỏ khi đọc).

import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { repairWavHeader, type Store, type Meeting } from './store.js';

const SAMPLE_RATE = 16000;
const BYTES_PER_MS = (SAMPLE_RATE * 2) / 1000; // s16le mono: 32 byte/ms
const KEEP_THRESHOLD_MS = 5000; // WAV ngắn hơn 5 s và 0 segment thì coi là rác

function wavPath(store: Store, id: string): string {
  return join(store.meetingDir(id), 'audio.wav');
}

async function wavDurationMs(store: Store, id: string): Promise<number> {
  try {
    const size = (await stat(wavPath(store, id))).size;
    return Math.max(0, size - 44) / BYTES_PER_MS;
  } catch {
    return 0;
  }
}

/** Quét cuộc kẹt: xoá rác, vá WAV cho cuộc đáng giữ, trả danh sách để hỏi khôi phục. */
export async function sweepUnfinished(store: Store): Promise<Meeting[]> {
  const unfinished = await store.findUnfinished(); // status === 'recording'
  const kept: Meeting[] = [];
  for (const m of unfinished) {
    const segments = await store.readSegments(m.id);
    const durMs = await wavDurationMs(store, m.id);
    const keep = segments.length > 0 || durMs >= KEEP_THRESHOLD_MS;
    if (keep) {
      try {
        await repairWavHeader(wavPath(store, m.id)); // vá header do crash chưa finalize
      } catch {
        // WAV thiếu/hỏng — vẫn giữ cuộc họp, chỉ mất phần audio.
      }
      kept.push(m);
    } else {
      await store.deleteMeeting(m.id);
    }
  }
  return kept;
}

/** Người dùng chọn khôi phục: chốt về 'stopped', lấy durationMs từ WAV. */
export async function recoverMeeting(store: Store, meetingId: string): Promise<Meeting | null> {
  const m = await store.readMeeting(meetingId);
  if (!m) return null;
  m.status = 'stopped';
  m.durationMs = Math.round(await wavDurationMs(store, meetingId));
  await store.writeMeeting(m);
  return m;
}

/** Người dùng chọn bỏ: xoá hẳn. */
export async function discardMeeting(store: Store, meetingId: string): Promise<void> {
  await store.deleteMeeting(meetingId);
}
