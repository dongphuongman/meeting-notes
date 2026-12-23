// Ranh giới main ↔ renderer. Đăng ký các handler IPC, uỷ thác cho Session /
// Store / Secrets. API key ở lại main — không handler nào trả key xuống renderer
// (chỉ trả boolean hasKey). Đây là chỗ thực thi ràng buộc "key không vào renderer".

import { ipcMain, clipboard, type BrowserWindow } from 'electron';
import { CH, LIMITS } from './ipc-contract.js';
import { type Session, type SessionEvent } from './session.js';
import type { Store } from './store.js';
import type { Secrets } from './secrets.js';
import type { Settings, LLMConfig, AsrConfig } from './settings.js';
import { DEFAULT_LLM_ENDPOINT, DEFAULT_LLM_MODEL } from './llm.js';
import {
  summarize,
  planSummary,
  renameSpeaker,
  renameMeeting,
  beginSummary,
  endSummary,
  type LLMClient,
} from './summarizer.js';
import { addTag, removeTag, setPinned } from './meeting-meta.js';
import { sweepUnfinished, recoverMeeting, discardMeeting } from './recovery.js';

export interface IpcDeps {
  session: Session;
  store: Store;
  secrets: Secrets;
  /** Kho khoá riêng cho key LLM tóm tắt (khác key Soniox). */
  summarySecrets: Secrets;
  /** Kho khoá riêng cho key ASR OpenAI-compatible đám mây (vd Qwen ASR). */
  asrSecrets: Secrets;
  /** Cấu hình LLM không bí mật (endpoint/model) — người dùng tự đặt. */
  settings: Settings;
  /** Dựng LLM client — index.ts quyết thật hay giả (E2E). */
  makeLLM: (apiKey: string, endpoint: string, model: string) => LLMClient;
  /** Điều kiện key cho phiên ghi. index.ts quyết theo provider ASR đã chọn
   *  (Soniox cần key; Whisper local không) — ipc.ts KHÔNG cần biết tên provider. */
  getStartKey: () => Promise<{ apiKey: string | null; requiresKey: boolean }>;
  /** Context window cho ước lượng/chia khối; E2E hạ nhỏ để dựng ca > 3 khối. */
  summaryContextWindow?: number;
  getWindow: () => BrowserWindow | null;
}

export function registerIpc(deps: IpcDeps): void {
  const { session, store, secrets, summarySecrets, asrSecrets, settings, makeLLM, getWindow } = deps;
  const contextWindow = deps.summaryContextWindow;

  // Bắt đầu ghi: apiKey lấy từ kho khoá Ở MAIN, renderer chỉ báo có quyền mic hay
  // không. Renderer không bao giờ chạm vào key (bảng 2.4 R2/R3/R5 xử ở Session).
  ipcMain.handle(CH.recordingStart, async (_e, hasMicPermission: boolean) => {
    const { apiKey, requiresKey } = await deps.getStartKey();
    return session.start({ apiKey, hasMicPermission, requiresKey });
  });

  ipcMain.handle(CH.recordingStop, () => session.stop());

  // Audio: fire-and-forget từ renderer. Chuyển ArrayBuffer → Buffer rồi vào phiên
  // (ghi WAV trước, gửi ASR sau). Không chặn renderer.
  ipcMain.on(CH.audioChunk, (_e, pcm: ArrayBuffer) => {
    void session.pushAudio(Buffer.from(pcm));
  });

  ipcMain.handle(CH.meetingsList, () => store.listMeetings());
  ipcMain.handle(CH.meetingGet, (_e, id: string) => store.readMeeting(id));
  ipcMain.handle(CH.meetingSegments, (_e, id: string) => store.readSegments(id));
  ipcMain.handle(CH.meetingDelete, (_e, id: string) => store.deleteMeeting(id));

  // Bí mật: nhận key ĐI LÊN (người dùng nhập ở Cài đặt) là hợp lệ; đọc key trả
  // XUỐNG là cấm — chỉ trả boolean.
  ipcMain.handle(CH.secretsSetKey, (_e, key: string) => secrets.setKey(key));
  ipcMain.handle(CH.secretsSetKeyPlaintext, (_e, key: string) => secrets.setKeyPlaintext(key));
  ipcMain.handle(CH.secretsHasKey, async () => (await secrets.getKey()) !== null);

  // Key LLM tóm tắt (kho khoá riêng, cùng cơ chế — không lộ xuống renderer).
  ipcMain.handle(CH.secretsSetSummaryKey, (_e, key: string) => summarySecrets.setKey(key));
  ipcMain.handle(CH.secretsSetSummaryKeyPlaintext, (_e, key: string) => summarySecrets.setKeyPlaintext(key));
  ipcMain.handle(CH.secretsHasSummaryKey, async () => (await summarySecrets.getKey()) !== null);

  // Key ASR đám mây OpenAI-compatible (kho khoá riêng, cùng cơ chế; local để trống).
  ipcMain.handle(CH.secretsSetAsrKey, (_e, key: string) => asrSecrets.setKey(key));
  ipcMain.handle(CH.secretsSetAsrKeyPlaintext, (_e, key: string) => asrSecrets.setKeyPlaintext(key));
  ipcMain.handle(CH.secretsHasAsrKey, async () => (await asrSecrets.getKey()) !== null);

  // Đổi tên người nói (QĐ-05): đánh dấu stale + xoá cache. Không gọi LLM.
  ipcMain.handle(CH.speakerRename, (_e, meetingId: string, speakerId: string, name: string) =>
    renameSpeaker({ store }, meetingId, speakerId, name),
  );

  // Đổi tên cuộc họp (FR-19).
  ipcMain.handle(CH.meetingRename, (_e, meetingId: string, title: string) =>
    renameMeeting({ store }, meetingId, title),
  );

  // Nhãn và ghim (SRS-01, SRS-03). Kiểm tra đầu vào nằm trong meeting-meta.
  ipcMain.handle(CH.meetingAddTag, (_e, meetingId: unknown, tag: unknown) => addTag(store, meetingId, tag));
  ipcMain.handle(CH.meetingRemoveTag, (_e, meetingId: unknown, tag: unknown) => removeTag(store, meetingId, tag));
  ipcMain.handle(CH.meetingSetPinned, (_e, meetingId: unknown, pinned: unknown) =>
    setPinned(store, meetingId, pinned),
  );

  // Ước lượng chi phí trước khi tóm tắt (FR-30): số lượt gọi + có cần xác nhận.
  ipcMain.handle(CH.summaryPlan, async (_e, meetingId: string) => {
    const segments = await store.readSegments(meetingId);
    return planSummary(segments, { contextWindow });
  });

  // Sinh tóm tắt (QĐ-03). status: stopped/done/error → summarizing → done/stopped.
  ipcMain.handle(CH.summaryGenerate, async (_e, meetingId: string, language: 'vi' | 'en') => {
    const before = await beginSummary(store, meetingId);
    if (!before) return { ok: false, error: { kind: 'no_content', message: 'Không tìm thấy cuộc họp.' } };

    const key = await summarySecrets.getKey();
    const cfg = await settings.getLLM();
    const endpoint = cfg.endpoint || process.env['SUMMARY_ENDPOINT'] || DEFAULT_LLM_ENDPOINT;
    const model = cfg.model || process.env['SUMMARY_MODEL'] || DEFAULT_LLM_MODEL;
    // Có key HOẶC đã đặt endpoint tự chọn (local API thường không cần key) là đủ.
    const configured = key !== null || cfg.endpoint !== '';
    const result = await summarize({ store, llm: makeLLM(key ?? '', endpoint, model) }, meetingId, {
      hasApiKey: configured,
      contextWindow,
      language: language === 'en' ? 'en' : 'vi',
      onProgress: (p) => {
        const w = getWindow();
        if (w && !w.isDestroyed()) w.webContents.send(CH.summaryProgress, p);
      },
    });

    // FR-34: lỗi thì lùi về stopped, không kẹt ở summarizing.
    await endSummary(store, meetingId, result.ok);
    return result;
  });

  // Khôi phục sau crash (FR-16): quét cuộc kẹt, khôi phục hoặc bỏ.
  ipcMain.handle(CH.recoveryList, () => sweepUnfinished(store));
  ipcMain.handle(CH.recoveryRecover, (_e, meetingId: string) => recoverMeeting(store, meetingId));
  ipcMain.handle(CH.recoveryDiscard, (_e, meetingId: string) => discardMeeting(store, meetingId));

  // Cấu hình LLM (endpoint/model) — cho phép trỏ tới API OpenAI-compatible bất kỳ.
  ipcMain.handle(CH.settingsGetLLM, () => settings.getLLM());
  ipcMain.handle(CH.settingsSetLLM, (_e, cfg: LLMConfig) => settings.setLLM(cfg));

  // Cấu hình ASR (provider + endpoint/model Whisper) — chọn Soniox đám mây hay
  // Whisper local. Đổi provider có hiệu lực ở phiên ghi kế tiếp.
  ipcMain.handle(CH.settingsGetASR, () => settings.getASR());
  ipcMain.handle(CH.settingsSetASR, (_e, cfg: AsrConfig) => settings.setASR(cfg));

  // Copy Markdown qua clipboard của Electron (đáng tin hơn navigator.clipboard
  // trên file://, không phụ thuộc focus/quyền).
  ipcMain.handle(CH.clipboardWrite, (_e, text: string) => clipboard.writeText(text));

  ipcMain.handle(CH.limitsGet, () => LIMITS);
}

/** Nối sự kiện phiên tới renderer. Dùng làm `onEvent` của Session ở index.ts. */
export function makeSessionEventForwarder(getWindow: () => BrowserWindow | null): (evt: SessionEvent) => void {
  return (evt) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(CH.sessionEvent, evt);
  };
}
