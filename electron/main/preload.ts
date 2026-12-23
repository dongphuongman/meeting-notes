// contextBridge: phơi một API typed, tối thiểu ra `window.api`. KHÔNG có đường
// nào lấy API key xuống renderer — chỉ có setKey (đi lên) và hasApiKey (boolean).
// Không localStorage, không nodeIntegration; đây là mặt tiếp xúc duy nhất.

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { CH, LIMITS, type Limits } from './ipc-contract.js';
import type { StartOutcome, SessionEvent } from './session.js';
import type { AsrConfig } from './settings.js';
import type { Meeting, Segment } from './store.js';
import type { SetKeyResult, SetKeyPlaintextResult } from './secrets.js';
import type { MeetingUpdateResult } from './meeting-meta.js';
import type { SummarizeResult, RenameResult, SummaryPlan } from './summarizer.js';

export interface SummaryProgress {
  phase: 'mapping' | 'reducing';
  index: number;
  total: number;
}

const api = {
  /** Bắt đầu ghi. Chỉ truyền quyền mic; API key do main tự lấy từ kho khoá. */
  startRecording: (hasMic: boolean): Promise<StartOutcome> => ipcRenderer.invoke(CH.recordingStart, hasMic),
  stopRecording: (): Promise<Meeting | null> => ipcRenderer.invoke(CH.recordingStop),
  /** Đẩy một khối PCM s16le lên main (ghi WAV + gửi ASR). Fire-and-forget. */
  pushAudio: (pcm: ArrayBuffer): void => ipcRenderer.send(CH.audioChunk, pcm),

  listMeetings: (): Promise<Meeting[]> => ipcRenderer.invoke(CH.meetingsList),
  getMeeting: (id: string): Promise<Meeting | null> => ipcRenderer.invoke(CH.meetingGet, id),
  getSegments: (id: string): Promise<Segment[]> => ipcRenderer.invoke(CH.meetingSegments, id),
  deleteMeeting: (id: string): Promise<void> => ipcRenderer.invoke(CH.meetingDelete, id),

  /** Lưu key (đi lên main để mã hoá qua kho khoá OS). */
  setApiKey: (key: string): Promise<SetKeyResult> => ipcRenderer.invoke(CH.secretsSetKey, key),
  setApiKeyPlaintext: (key: string): Promise<SetKeyPlaintextResult> =>
    ipcRenderer.invoke(CH.secretsSetKeyPlaintext, key),
  /** Chỉ trả boolean — key KHÔNG bao giờ xuống renderer. */
  hasApiKey: (): Promise<boolean> => ipcRenderer.invoke(CH.secretsHasKey),

  // Key LLM tóm tắt (kho khoá riêng).
  setSummaryApiKey: (key: string): Promise<SetKeyResult> => ipcRenderer.invoke(CH.secretsSetSummaryKey, key),
  setSummaryApiKeyPlaintext: (key: string): Promise<SetKeyPlaintextResult> =>
    ipcRenderer.invoke(CH.secretsSetSummaryKeyPlaintext, key),
  hasSummaryApiKey: (): Promise<boolean> => ipcRenderer.invoke(CH.secretsHasSummaryKey),

  // Key ASR đám mây OpenAI-compatible (vd Qwen ASR) — kho khoá riêng.
  setAsrApiKey: (key: string): Promise<SetKeyResult> => ipcRenderer.invoke(CH.secretsSetAsrKey, key),
  setAsrApiKeyPlaintext: (key: string): Promise<SetKeyPlaintextResult> =>
    ipcRenderer.invoke(CH.secretsSetAsrKeyPlaintext, key),
  hasAsrApiKey: (): Promise<boolean> => ipcRenderer.invoke(CH.secretsHasAsrKey),
  /** Cấu hình LLM (endpoint/model) — trỏ tới API OpenAI-compatible bất kỳ (kể cả local). */
  getLLMConfig: (): Promise<{ endpoint: string; model: string }> => ipcRenderer.invoke(CH.settingsGetLLM),
  setLLMConfig: (cfg: { endpoint: string; model: string }): Promise<void> =>
    ipcRenderer.invoke(CH.settingsSetLLM, cfg),
  /** Cấu hình ASR (provider Soniox/Whisper + endpoint/model Whisper). */
  getASRConfig: (): Promise<AsrConfig> => ipcRenderer.invoke(CH.settingsGetASR),
  setASRConfig: (cfg: AsrConfig): Promise<void> => ipcRenderer.invoke(CH.settingsSetASR, cfg),

  /** Ước lượng chi phí trước khi tóm tắt (FR-30). */
  getSummaryPlan: (meetingId: string): Promise<SummaryPlan> => ipcRenderer.invoke(CH.summaryPlan, meetingId),
  /** Sinh tóm tắt map-reduce (QĐ-03) theo ngôn ngữ UI. */
  generateSummary: (meetingId: string, language: 'vi' | 'en'): Promise<SummarizeResult> =>
    ipcRenderer.invoke(CH.summaryGenerate, meetingId, language),
  /** Đổi tên người nói (QĐ-05). */
  renameSpeaker: (meetingId: string, speakerId: string, name: string): Promise<RenameResult> =>
    ipcRenderer.invoke(CH.speakerRename, meetingId, speakerId, name),
  /** Đổi tên cuộc họp (FR-19). */
  renameMeeting: (meetingId: string, title: string): Promise<RenameResult> =>
    ipcRenderer.invoke(CH.meetingRename, meetingId, title),
  // Nhãn và ghim (SRS-01, SRS-03). Lỗi là mã `reason`, giao diện tự dịch.
  addTag: (meetingId: string, tag: string): Promise<MeetingUpdateResult> =>
    ipcRenderer.invoke(CH.meetingAddTag, meetingId, tag),
  removeTag: (meetingId: string, tag: string): Promise<MeetingUpdateResult> =>
    ipcRenderer.invoke(CH.meetingRemoveTag, meetingId, tag),
  setPinned: (meetingId: string, pinned: boolean): Promise<MeetingUpdateResult> =>
    ipcRenderer.invoke(CH.meetingSetPinned, meetingId, pinned),
  onSummaryProgress: (cb: (p: SummaryProgress) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, p: SummaryProgress): void => cb(p);
    ipcRenderer.on(CH.summaryProgress, listener);
    return () => ipcRenderer.removeListener(CH.summaryProgress, listener);
  },

  // Khôi phục sau crash (FR-16).
  listUnfinished: (): Promise<Meeting[]> => ipcRenderer.invoke(CH.recoveryList),
  recoverMeeting: (id: string): Promise<Meeting | null> => ipcRenderer.invoke(CH.recoveryRecover, id),
  discardUnfinished: (id: string): Promise<void> => ipcRenderer.invoke(CH.recoveryDiscard, id),

  /** Ghi text vào clipboard (qua Electron, đáng tin trên file://). */
  copyToClipboard: (text: string): Promise<void> => ipcRenderer.invoke(CH.clipboardWrite, text),

  /** Giới hạn độ dài (QĐ-06) — đồng bộ, hằng số dùng chung với main. */
  limits: (): Limits => LIMITS,

  /** Nghe sự kiện phiên (partial/segment/asr_state/asr_dead/duration). Trả hàm huỷ. */
  onSessionEvent: (cb: (evt: SessionEvent) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, payload: SessionEvent): void => cb(payload);
    ipcRenderer.on(CH.sessionEvent, listener);
    return () => ipcRenderer.removeListener(CH.sessionEvent, listener);
  },
};

contextBridge.exposeInMainWorld('api', api);

/** Kiểu của `window.api` — renderer import type này để gọi có kiểm tra kiểu. */
export type Api = typeof api;
