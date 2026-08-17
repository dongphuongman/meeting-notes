import { describe, it, expect } from 'vitest';
import { applyEvent, type SessionEventName } from '../../electron/main/session.js';
import type { MeetingStatus } from '../../electron/main/store.js';

// Phase 3 — bảng chuyển trạng thái cuộc họp (mục 2.2), GỒM CẢ ô "không hợp lệ".
// Ô không hợp lệ phải bị từ chối tường minh (trả 'invalid'), không văng exception
// chưa bắt, không âm thầm cho qua.

// Bảng 2.2 dạng {status}×{event} → kết quả.
const TABLE: Record<MeetingStatus, Partial<Record<SessionEventName, MeetingStatus | 'invalid'>>> = {
  recording: {
    stop: 'stopped',
    asr_error: 'recording', // QĐ-01: ASR lỗi KHÔNG dừng ghi âm
    summarize: 'invalid',
    summary_done: 'invalid',
    summary_fail: 'invalid',
  },
  stopped: {
    stop: 'invalid',
    asr_error: 'invalid',
    summarize: 'summarizing',
    summary_done: 'invalid',
    summary_fail: 'invalid',
  },
  summarizing: {
    stop: 'invalid',
    asr_error: 'invalid',
    summarize: 'invalid',
    summary_done: 'done',
    summary_fail: 'stopped', // lùi về stopped
  },
  done: {
    stop: 'invalid',
    asr_error: 'invalid',
    summarize: 'summarizing', // tạo lại tóm tắt
    summary_done: 'invalid',
    summary_fail: 'invalid',
  },
  error: {
    stop: 'invalid',
    asr_error: 'invalid',
    summarize: 'summarizing',
    summary_done: 'done',
    summary_fail: 'invalid',
  },
};

describe('bảng chuyển trạng thái 2.2', () => {
  for (const status of Object.keys(TABLE) as MeetingStatus[]) {
    for (const [event, expected] of Object.entries(TABLE[status]) as [SessionEventName, MeetingStatus | 'invalid'][]) {
      it(`${status} + ${event} → ${expected}`, () => {
        expect(applyEvent(status, event)).toBe(expected);
      });
    }
  }
});
