// Điều phối phiên ghi: audio → (WAV trước) + (ASR sau) → store. Đây là mắt xích
// v1 đứt (renderer gọi thẳng ASR, persistence không chạy nên Lịch sử luôn rỗng).
//
// Nguyên tắc sống còn:
// - Ghi WAV TRƯỚC, gửi ASR SAU. Không bao giờ mất audio (QĐ-01, BB-1).
// - Segment persist NGAY khi chốt (FR-08), không gom lại, không chờ nhịp 30 s.
// - ASR chết KHÔNG dừng ghi âm; đếm droppedAudioMs, báo người dùng (QĐ-01).
// - Dừng: chờ token cuối có hạn (ASR lo, ≤ 5 s), vá header WAV, rồi quyết định
//   xoá cuộc rỗng hay giữ (QĐ-02).
//
// Không phụ thuộc Electron — mọi phụ thuộc (store, ASR, WAV, đồng hồ, id) tiêm
// vào để test được ngoài app. ipc.ts nối lớp này với renderer.

import { join } from 'node:path';
import type { Store, Meeting, MeetingStatus, Segment, WavWriter } from './store.js';
import type { ASRCallbacks, ASRProvider, ASRState } from './asr/types.js';

// ── Máy trạng thái cuộc họp (mục 2.2) ─────────────────────────────────────────

export type SessionEventName = 'stop' | 'asr_error' | 'summarize' | 'summary_done' | 'summary_fail';

/** Áp một sự kiện lên trạng thái. Ô "không hợp lệ" trả 'invalid' — người gọi
 *  phải từ chối tường minh, không âm thầm cho qua. */
export function applyEvent(status: MeetingStatus, event: SessionEventName): MeetingStatus | 'invalid' {
  switch (status) {
    case 'recording':
      if (event === 'stop') return 'stopped';
      if (event === 'asr_error') return 'recording'; // QĐ-01: ASR lỗi không dừng ghi
      return 'invalid';
    case 'stopped':
      if (event === 'summarize') return 'summarizing';
      return 'invalid';
    case 'summarizing':
      if (event === 'summary_done') return 'done';
      if (event === 'summary_fail') return 'stopped'; // lùi về stopped
      return 'invalid';
    case 'done':
      if (event === 'summarize') return 'summarizing';
      return 'invalid';
    case 'error':
      if (event === 'summarize') return 'summarizing';
      if (event === 'summary_done') return 'done';
      return 'invalid';
  }
}

// ── Sự kiện phát ra renderer ──────────────────────────────────────────────────

export type SessionEvent =
  | { type: 'partial'; text: string; speakerId: string }
  | { type: 'segment'; segment: Segment }
  | { type: 'asr_state'; state: ASRState }
  | { type: 'asr_dead'; droppedAudioMs: number }
  | { type: 'duration'; durationMs: number };

// ── Cấu hình & kết quả ────────────────────────────────────────────────────────

export interface SessionConfig {
  store: Store;
  /** Dựng provider ASR. Có thể async (index.ts đọc cấu hình chọn Soniox/Whisper).
   *  Session KHÔNG biết provider nào — chỉ nhận `ASRProvider`. */
  createAsr: (apiKey: string, callbacks: ASRCallbacks) => ASRProvider | Promise<ASRProvider>;
  createWav: (path: string) => Promise<WavWriter>;
  now: () => number;
  newId: () => string;
  sampleRate?: number;
  tickMs?: number;
  onEvent?: (evt: SessionEvent) => void;
}

export interface StartConditions {
  apiKey: string | null;
  hasMicPermission: boolean;
  /** Provider có bắt buộc API key không (Soniox: có; Whisper local: không). Mặc
   *  định `true` để giữ nguyên hành vi R2 cũ. Session không suy ra từ tên provider
   *  — người gọi (biết provider) quyết. */
  requiresKey?: boolean;
}

export type StartOutcome =
  | { ok: true; meetingId: string }
  | { ok: false; reason: 'busy' | 'no_api_key' | 'no_mic' };

export class Session {
  private readonly cfg: Required<Pick<SessionConfig, 'sampleRate' | 'tickMs'>> & SessionConfig;
  private meeting: Meeting | null = null;
  private asr: ASRProvider | null = null;
  private wav: WavWriter | null = null;
  private startedAt = 0;
  private droppedAudioMs = 0;
  private segmentCount = 0;
  private persistChain: Promise<void> = Promise.resolve();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private stopResult: Promise<Meeting | null> | null = null;

  constructor(config: SessionConfig) {
    this.cfg = { sampleRate: 16000, tickMs: 30000, ...config };
  }

  get isRunning(): boolean {
    return this.meeting !== null;
  }
  get status(): MeetingStatus | null {
    return this.meeting?.status ?? null;
  }
  get currentMeetingId(): string | null {
    return this.meeting?.id ?? null;
  }

  // ── Bắt đầu (bảng quyết định 2.4) ───────────────────────────────────────────

  async start(cond: StartConditions): Promise<StartOutcome> {
    if (this.isRunning) return { ok: false, reason: 'busy' }; // R5: giữ nguyên phiên cũ
    // R2: chưa có key → Cài đặt. Whisper local không cần key (requiresKey=false).
    if (cond.requiresKey !== false && !cond.apiKey) return { ok: false, reason: 'no_api_key' };
    if (!cond.hasMicPermission) return { ok: false, reason: 'no_mic' }; // R3: chưa có quyền mic
    // R1/R4: đủ điều kiện thì ghi; kết nối được Soniox hay không do ASR báo async,
    // KHÔNG chặn ghi âm (R4: mất mạng vẫn ghi audio, transcript báo lỗi).

    const id = this.cfg.newId();
    const createdAt = this.cfg.now();
    this.meeting = {
      id,
      title: 'Cuộc họp mới',
      status: 'recording',
      createdAt,
      durationMs: 0,
      droppedAudioMs: 0,
      speakerNames: {},
    };
    this.startedAt = createdAt;
    this.droppedAudioMs = 0;
    this.segmentCount = 0;
    this.persistChain = Promise.resolve();
    this.stopResult = null;

    await this.cfg.store.createMeeting(this.meeting);
    // WAV mở TRƯỚC khi có bất kỳ audio nào — không có audio thì file rỗng-header
    // hợp lệ, không phải "WAV rỗng rác" (khác hẳn ca R2/R3 không tạo gì).
    this.wav = await this.cfg.createWav(join(this.cfg.store.meetingDir(id), 'audio.wav'));

    // apiKey có thể null với provider không cần key → truyền '' cho createAsr.
    this.asr = await this.cfg.createAsr(cond.apiKey ?? '', this.asrCallbacks(id));
    await this.asr.start();

    this.tickTimer = setInterval(() => void this.updateDuration(), this.cfg.tickMs);
    return { ok: true, meetingId: id };
  }

  private asrCallbacks(meetingId: string): ASRCallbacks {
    return {
      onSegment: (segment) => {
        this.segmentCount++;
        // Persist NGAY, nối tiếp vào hàng đợi để giữ thứ tự và không đua nhau.
        this.persistChain = this.persistChain
          .then(() => this.cfg.store.appendSegment(meetingId, segment))
          .catch(() => {
            /* lỗi ghi đĩa hiếm; không làm sập phiên, audio WAV vẫn còn */
          });
        this.emit({ type: 'segment', segment });
      },
      onPartial: (text, speakerId) => this.emit({ type: 'partial', text, speakerId }),
      onStateChange: (state) => this.emit({ type: 'asr_state', state }),
      onError: () => {
        // QĐ-01: ASR lỗi KHÔNG đổi trạng thái cuộc họp — vẫn 'recording'. Chỉ
        // phát sự kiện để UI hiện banner thường trực.
        this.emit({ type: 'asr_dead', droppedAudioMs: this.droppedAudioMs });
      },
      onDroppedAudio: (bytes) => {
        this.droppedAudioMs += this.bytesToMs(bytes);
      },
    };
  }

  // ── Audio ───────────────────────────────────────────────────────────────────

  /** Đẩy một khối PCM s16le. Ghi WAV TRƯỚC (không bao giờ mất audio), gửi ASR SAU. */
  async pushAudio(pcm: Buffer): Promise<void> {
    if (this.status !== 'recording' || !this.wav) return;
    await this.wav.write(pcm); // BB-1: đĩa trước
    this.asr?.pushAudio(pcm); // mạng sau; không listening thì báo dropped, không throw
  }

  /** Nhịp 30 s: chỉ cập nhật durationMs (segment đã persist riêng lúc chốt). */
  async updateDuration(): Promise<void> {
    if (!this.meeting || this.status !== 'recording') return;
    const current = this.meeting;
    const durationMs = this.cfg.now() - this.startedAt;
    current.durationMs = durationMs;
    // Chỉ sửa trường của phiên; nhãn, ghim, tên… lấy từ đĩa. `status` do phiên
    // làm chủ trong lúc ghi.
    const saved = await this.cfg.store.updateMeeting(
      current.id,
      (m) => {
        m.status = 'recording';
        m.durationMs = durationMs;
      },
      current,
    );
    // Giữ bản trong bộ nhớ theo kịp đĩa, phòng khi file hỏng. Đang dừng thì KHÔNG
    // thay: doStop đang giữ `current` và đổi status trên chính đối tượng đó.
    if (saved && this.meeting === current && !this.stopResult) this.meeting = saved;
    this.emit({ type: 'duration', durationMs });
  }

  /** Chờ mọi segment đang xếp hàng ghi xong (dùng trong test và khi dừng). */
  async flushPersist(): Promise<void> {
    await this.persistChain;
  }

  // ── Dừng (QĐ-04 + QĐ-02) ────────────────────────────────────────────────────

  /** Dừng phiên. Idempotent: gọi nhiều lần trả cùng kết quả, không nhân đôi. */
  async stop(): Promise<Meeting | null> {
    if (this.stopResult) return this.stopResult;
    if (!this.meeting) return null;
    this.stopResult = this.doStop();
    return this.stopResult;
  }

  private async doStop(): Promise<Meeting | null> {
    const meeting = this.meeting!;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    // ASR gửi frame rỗng, chờ token cuối có hạn (≤ finishTimeoutMs ~ 5 s, QĐ-04),
    // flush segment cuối qua onSegment → xếp vào persistChain.
    await this.asr?.stop();
    await this.flushPersist(); // đảm bảo mọi segment đã xuống đĩa trước khi đếm

    await this.wav?.finalize(); // vá header WAV (FR-11)

    const next = applyEvent(meeting.status, 'stop');
    meeting.status = next === 'invalid' ? meeting.status : next; // recording → stopped
    meeting.durationMs = this.cfg.now() - this.startedAt;
    meeting.droppedAudioMs = this.droppedAudioMs;

    let result: Meeting | null;
    if (this.segmentCount === 0 && this.droppedAudioMs === 0) {
      // QĐ-02: rỗng thật → xoá sạch, stop() trả null.
      await this.cfg.store.deleteMeeting(meeting.id);
      result = null;
    } else {
      // null = cuộc họp đã bị xoá trong lúc ghi, không tạo lại.
      result = await this.cfg.store.updateMeeting(
        meeting.id,
        (m) => {
          m.status = meeting.status;
          m.durationMs = meeting.durationMs;
          m.droppedAudioMs = meeting.droppedAudioMs;
        },
        meeting,
      );
    }

    this.meeting = null;
    this.asr = null;
    this.wav = null;
    return result;
  }

  // ── Tiện ích ──────────────────────────────────────────────────────────────

  /** Byte PCM s16le → mili-giây audio. 16 kHz mono 16-bit: 32 byte / ms. */
  private bytesToMs(bytes: number): number {
    return (bytes / (this.cfg.sampleRate * 2)) * 1000;
  }

  private emit(evt: SessionEvent): void {
    this.cfg.onEvent?.(evt);
  }
}
