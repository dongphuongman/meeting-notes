// Provider Soniox: WebSocket client nói đúng protocol realtime, gom token thành
// segment, tự kết nối lại có backoff, phân loại lỗi theo error_type.
//
// Bất biến phải giữ (mục 2.3), đều là chỗ v1 sai:
// - BB-1: pushAudio khi không listening KHÔNG throw; bỏ phần gửi mạng, báo dropped.
// - BB-2: token is_final chỉ tạo segment đúng một lần (chống gửi lại).
// - BB-3: reconnectAttempts CHỈ reset khi kết nối đã ổn định, KHÔNG reset trong
//   openSocket() — reset sai chỗ là nguồn reconnect vô hạn của v1.
// - BB-4: sau stop() không callback nào chạy nữa.
// - BB-5: baseMs cộng dồn qua mỗi lần xoay kết nối; timestamp không nhảy về 0.

import { WebSocket } from 'ws';
import type { ASRCallbacks, ASRProvider, ASRState, Segment } from './types.js';

// ── Kiểu bản tin trên dây (đủ để parse phía client) ───────────────────────────
interface WireToken {
  text: string;
  is_final: boolean;
  speaker?: string;
  start_ms?: number;
  end_ms?: number;
}
interface TokensMessage {
  tokens: WireToken[];
}
interface FinishedMessage {
  finished: true;
}
interface ErrorMessage {
  error_type: string;
  error_code?: number;
  error_message?: string;
}

// ── Gom token → segment (FR-07). Thuần, không I/O — test riêng được. ───────────
interface SegmenterCallbacks {
  onSegment(seg: Segment): void;
  onPartial?(text: string, speakerId: string): void;
}
interface Group {
  speakerId: string;
  text: string;
  startMs: number; // đã cộng baseMs (effective)
  endMs: number;
}

export class Segmenter {
  private baseMs = 0;
  private lastRawEnd = 0; // end raw lớn nhất của stream hiện tại (để cộng dồn base khi xoay)
  private finalizedRawEnd = -1; // biên raw đã final; token có start < biên là gửi lại → bỏ (BB-2)
  private group: Group | null = null;

  constructor(private readonly cb: SegmenterCallbacks) {}

  push(tokens: WireToken[]): void {
    const partials: WireToken[] = [];
    for (const t of tokens) {
      if (!t.is_final) {
        partials.push(t);
        continue;
      }
      const rawStart = t.start_ms ?? this.lastRawEnd;
      const rawEnd = t.end_ms ?? rawStart;
      // BB-2: token final gửi lại (không tiến về phía trước) → bỏ, không nhân đôi.
      if (t.start_ms !== undefined && t.start_ms < this.finalizedRawEnd) continue;
      this.lastRawEnd = Math.max(this.lastRawEnd, rawEnd);
      this.finalizedRawEnd = Math.max(this.finalizedRawEnd, rawEnd);
      if (t.text === '') continue; // TC-SEG-005: token rỗng → không tạo segment rỗng
      const speaker = t.speaker ?? '1'; // TC-SEG-006: thiếu speaker → mặc định "1"
      const startMs = this.baseMs + rawStart;
      const endMs = this.baseMs + rawEnd;
      if (!this.group) {
        this.group = { speakerId: speaker, text: t.text, startMs, endMs };
      } else if (this.group.speakerId === speaker) {
        this.group.text += t.text;
        this.group.endMs = endMs;
      } else {
        this.flushGroup(); // đổi người nói → cắt segment (FR-07)
        this.group = { speakerId: speaker, text: t.text, startMs, endMs };
      }
    }
    if (partials.length > 0 && this.cb.onPartial) {
      const text = partials.map((p) => p.text).join('');
      const speaker = partials[partials.length - 1]!.speaker ?? '1';
      this.cb.onPartial(text, speaker);
    }
  }

  /** Xoay kết nối: cộng dồn baseMs, reset biên raw cho stream mới (BB-5). Group
   *  đang dở được giữ nguyên vì timestamp của nó đã ở dạng effective. */
  rotate(): void {
    this.baseMs += this.lastRawEnd;
    this.lastRawEnd = 0;
    this.finalizedRawEnd = -1;
  }

  /** Flush nốt nhóm cuối (khi finished hoặc dừng). */
  flush(): void {
    this.flushGroup();
  }

  private flushGroup(): void {
    if (!this.group) return;
    this.cb.onSegment({ ...this.group });
    this.group = null;
  }
}

// ── Backoff và phân loại lỗi ──────────────────────────────────────────────────

/** Khoảng chờ luỹ thừa: base * 2^(attempt-1). attempt bắt đầu từ 1. */
export function backoffDelayMs(attempt: number, baseMs = 1000): number {
  return baseMs * 2 ** (attempt - 1);
}

export interface ErrorClass {
  recoverable: boolean;
  kind: 'fatal' | 'retry' | 'retry_long' | 'rotate';
}

/** Phân nhánh theo error_type (bảng 2.5) — KHÔNG theo error_message. */
export function classifyError(errorType: string): ErrorClass {
  if (errorType === 'unauthenticated') return { recoverable: false, kind: 'fatal' };
  if (errorType.endsWith('_budget_exhausted')) return { recoverable: false, kind: 'fatal' };
  if (errorType === 'limit_exceeded') return { recoverable: true, kind: 'retry_long' };
  if (errorType === 'service_unavailable' || errorType === 'internal_error' || errorType === 'request_timeout') {
    return { recoverable: true, kind: 'retry' };
  }
  if (errorType === 'max_duration_reached') return { recoverable: true, kind: 'rotate' };
  return { recoverable: false, kind: 'fatal' }; // error_type lạ → fatal, tránh reconnect vô hạn
}

// Không để timer giữ tiến trình sống: vòng đời do app/WebSocket quyết, không phải
// timer. Trong lúc ghi, WebSocket (I/O) giữ event loop sống nên timer vẫn bắn;
// lúc thoát, timer đã unref không chặn tiến trình exit.
function unref(t: ReturnType<typeof setTimeout>): ReturnType<typeof setTimeout> {
  (t as unknown as { unref?: () => void }).unref?.();
  return t;
}

const USER_MESSAGES: Record<string, string> = {
  unauthenticated: 'API key không hợp lệ. Kiểm tra lại trong Cài đặt.',
  limit_exceeded: 'Vượt giới hạn phiên đồng thời. Thử lại sau ít phút.',
  service_unavailable: 'Soniox tạm thời không phản hồi. Đang kết nối lại.',
  internal_error: 'Soniox gặp lỗi nội bộ. Đang kết nối lại.',
  request_timeout: 'Yêu cầu quá hạn. Đang kết nối lại.',
  max_duration_reached: 'Đang làm mới phiên.',
};
function userMessageFor(errorType: string): string {
  if (errorType.endsWith('_budget_exhausted')) return 'Tài khoản Soniox đã hết hạn mức.';
  return USER_MESSAGES[errorType] ?? `Lỗi Soniox: ${errorType}.`;
}

// ── Provider ──────────────────────────────────────────────────────────────────

export interface SonioxOptions {
  url: string;
  apiKey: string;
  model?: string;
  sampleRate?: number;
  enableDiarization?: boolean;
  maxReconnects?: number;
  baseDelayMs?: number;
  /** Kết nối phải mở liên tục ngần này ms mới coi là ổn định → reset bộ đếm (BB-3). */
  stabilizeMs?: number;
  /** Xoay kết nối CHỦ ĐỘNG sau ngần này ms, trước khi chạm trần 300 phút của
   *  Soniox (FR-10). Mặc định 299 phút. Không tính là một lần reconnect thất bại. */
  rotateAfterMs?: number;
  /** Chờ tối đa ngần này ms để nhận {finished} sau khi gửi frame rỗng. */
  finishTimeoutMs?: number;
  callbacks: ASRCallbacks;
  /** Tiêm để test; mặc định WebSocket của `ws`. */
  WebSocketCtor?: typeof WebSocket;
}

export class SonioxASR implements ASRProvider {
  private _state: ASRState = 'idle';
  private ws: WebSocket | null = null;
  private stopped = false;
  private fatal = false;
  private rotating = false;
  private longBackoff = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stabilizeTimer: ReturnType<typeof setTimeout> | null = null;
  private rotateTimer: ReturnType<typeof setTimeout> | null = null;
  private finishResolve: (() => void) | null = null;
  private readonly segmenter: Segmenter;

  private readonly url: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly sampleRate: number;
  private readonly enableDiarization: boolean;
  private readonly maxReconnects: number;
  private readonly baseDelayMs: number;
  private readonly stabilizeMs: number;
  private readonly rotateAfterMs: number;
  private readonly finishTimeoutMs: number;
  private readonly cb: ASRCallbacks;
  private readonly WS: typeof WebSocket;

  constructor(opts: SonioxOptions) {
    this.url = opts.url;
    this.apiKey = opts.apiKey;
    this.model = opts.model ?? 'stt-rt-v5';
    this.sampleRate = opts.sampleRate ?? 16000;
    this.enableDiarization = opts.enableDiarization ?? true;
    this.maxReconnects = opts.maxReconnects ?? 5;
    this.baseDelayMs = opts.baseDelayMs ?? 1000;
    this.stabilizeMs = opts.stabilizeMs ?? 1000;
    this.rotateAfterMs = opts.rotateAfterMs ?? 299 * 60 * 1000; // 299 phút < trần 300
    this.finishTimeoutMs = opts.finishTimeoutMs ?? 5000;
    this.cb = opts.callbacks;
    this.WS = opts.WebSocketCtor ?? WebSocket;
    this.segmenter = new Segmenter({
      onSegment: (s) => this.cb.onSegment?.(s),
      onPartial: (t, sp) => this.cb.onPartial?.(t, sp),
    });
  }

  get state(): ASRState {
    return this._state;
  }

  async start(): Promise<void> {
    if (this._state === 'connecting' || this._state === 'listening' || this._state === 'reconnecting') return;
    this.stopped = false;
    this.fatal = false;
    this.reconnectAttempts = 0; // khởi đầu, KHÔNG phải reset-trong-connect (BB-3)
    this.emitState('connecting');
    this.openSocket();
  }

  pushAudio(pcm: Buffer): void {
    if (this.stopped) return;
    const ws = this.ws;
    if (this._state === 'listening' && ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(pcm);
        return;
      } catch {
        // rơi xuống nhánh dropped bên dưới
      }
    }
    // BB-1: không gửi được lên mạng thì báo dropped; audio vẫn vào WAV ở session.
    this.cb.onDroppedAudio?.(pcm.length);
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    if (this._state === 'reconnecting') {
      // Đang chờ backoff: huỷ timer, KHÔNG nối lại, kết thúc ngay (TC-RC-007).
      this.teardown('finished');
      return;
    }
    if (this._state === 'idle' || this._state === 'error' || this._state === 'finished') {
      this.teardown(); // giữ nguyên state cuối
      return;
    }
    // listening/connecting: gửi frame rỗng, chờ finished có hạn (FR-11).
    const ws = this.ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(Buffer.alloc(0));
      } catch {
        /* ignore */
      }
      await this.waitForFinished();
    }
    this.teardown('finished');
  }

  // ── Vòng đời socket ─────────────────────────────────────────────────────────

  private openSocket(): void {
    let ws: WebSocket;
    try {
      ws = new this.WS(this.url);
    } catch {
      this.handleClose();
      return;
    }
    this.ws = ws;
    ws.on('open', () => this.handleOpen());
    ws.on('message', (data: Buffer, isBinary: boolean) => this.handleMessage(data, isBinary));
    ws.on('close', () => this.handleClose());
    ws.on('error', () => {
      /* nuốt lỗi; sự kiện 'close' sẽ theo sau và quyết định reconnect */
    });
  }

  private handleOpen(): void {
    if (this.stopped) return;
    const ws = this.ws;
    if (!ws) return;
    // api_key nằm trong BẢN TIN JSON ĐẦU TIÊN (không phải HTTP header).
    const config = {
      api_key: this.apiKey,
      model: this.model,
      audio_format: 'pcm_s16le',
      sample_rate: this.sampleRate,
      num_channels: 1,
      enable_speaker_diarization: this.enableDiarization,
    };
    try {
      ws.send(JSON.stringify(config));
    } catch {
      /* ignore */
    }
    this.emitState('listening');
    this.startStabilizeTimer();
    this.startRotateTimer();
  }

  /** Xoay kết nối: chuyển sang stream mới (cộng dồn baseMs), KHÔNG tính là thất
   *  bại. Dùng cho cả max_duration_reached lẫn xoay chủ động (FR-10). */
  private rotate(): void {
    if (this.stopped) return;
    this.rotating = true;
    this.segmenter.rotate();
    this.closeWs(); // handleClose thấy rotating → nối lại ngay, không tăng bộ đếm
  }

  private startRotateTimer(): void {
    if (this.rotateTimer) clearTimeout(this.rotateTimer);
    this.rotateTimer = unref(setTimeout(() => {
      this.rotateTimer = null;
      if (!this.stopped && this.ws && this.ws.readyState === WebSocket.OPEN) this.rotate();
    }, this.rotateAfterMs));
  }

  private handleMessage(data: Buffer, isBinary: boolean): void {
    if (this.stopped) return;
    if (isBinary) return; // server chỉ gửi JSON text
    let msg: TokensMessage | FinishedMessage | ErrorMessage;
    try {
      msg = JSON.parse(data.toString()) as TokensMessage | FinishedMessage | ErrorMessage;
    } catch {
      return;
    }
    if ('error_type' in msg) {
      this.handleErrorMessage(msg);
    } else if ('finished' in msg && msg.finished) {
      this.handleFinished();
    } else if ('tokens' in msg && Array.isArray(msg.tokens)) {
      this.segmenter.push(msg.tokens);
    }
  }

  private handleErrorMessage(msg: ErrorMessage): void {
    const cls = classifyError(msg.error_type);
    this.cb.onError?.({
      message: userMessageFor(msg.error_type),
      recoverable: cls.recoverable,
      errorType: msg.error_type,
      code: msg.error_code,
    });
    if (cls.kind === 'fatal') {
      this.fatal = true;
      this.emitState('error');
      this.closeWs();
      return;
    }
    if (cls.kind === 'rotate') {
      // max_duration_reached: xoay phiên mới, KHÔNG tính là một lần thất bại.
      this.rotate();
      return;
    }
    if (cls.kind === 'retry_long') this.longBackoff = true;
    // retry/retry_long: server sẽ đóng; handleClose lo việc nối lại.
  }

  private handleFinished(): void {
    if (this.stopped) return;
    this.segmenter.flush();
    const resolve = this.finishResolve;
    this.finishResolve = null;
    if (resolve) {
      resolve(); // đang trong stop() → để stop() teardown
    } else {
      this.teardown('finished'); // server tự finished (không do stop)
    }
  }

  private handleClose(): void {
    if (this.stabilizeTimer) {
      clearTimeout(this.stabilizeTimer);
      this.stabilizeTimer = null;
    }
    if (this.rotateTimer) {
      clearTimeout(this.rotateTimer);
      this.rotateTimer = null;
    }
    if (this.stopped || this.fatal || this._state === 'finished') return;
    if (this.rotating) {
      this.rotating = false;
      this.openSocket(); // xoay phiên: nối lại ngay, không tăng bộ đếm
      return;
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.reconnectAttempts >= this.maxReconnects) {
      // Hết lượt: dừng, báo lỗi CÓ NHẮC audio vẫn được lưu (TC-RC-004).
      this.emitState('error');
      this.cb.onError?.({
        message: `Mất kết nối tới Soniox sau ${this.maxReconnects} lần thử. Bản ghi âm vẫn được lưu, bạn có thể tạo lại transcript sau.`,
        recoverable: false,
      });
      return;
    }
    this.reconnectAttempts++;
    this.segmenter.rotate(); // stream mới → timestamp restart, cộng dồn baseMs (BB-5)
    const factor = this.longBackoff ? 4 : 1;
    this.longBackoff = false;
    const delay = backoffDelayMs(this.reconnectAttempts, this.baseDelayMs) * factor;
    this.emitState('reconnecting');
    this.cb.onReconnect?.(this.reconnectAttempts, delay);
    this.reconnectTimer = unref(setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped) this.openSocket();
    }, delay));
  }

  private startStabilizeTimer(): void {
    if (this.stabilizeTimer) clearTimeout(this.stabilizeTimer);
    this.stabilizeTimer = unref(setTimeout(() => {
      this.stabilizeTimer = null;
      // BB-3: chỉ reset khi kết nối đã ổn định (mở liên tục đủ lâu), KHÔNG reset
      // trong openSocket — nếu không, mở-rồi-đóng liên tục sẽ reset mãi → vô hạn.
      if (!this.stopped && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.reconnectAttempts = 0;
      }
    }, this.stabilizeMs));
  }

  private waitForFinished(): Promise<void> {
    return new Promise((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        this.finishResolve = null;
        clearTimeout(timer);
        resolve();
      };
      this.finishResolve = finish;
      const timer = setTimeout(finish, this.finishTimeoutMs);
    });
  }

  private closeWs(): void {
    const ws = this.ws;
    if (ws) {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
  }

  /** Dọn sạch: chặn callback về sau (BB-4), huỷ mọi timer, đóng socket, flush nốt. */
  private teardown(finalState?: ASRState): void {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.stabilizeTimer) {
      clearTimeout(this.stabilizeTimer);
      this.stabilizeTimer = null;
    }
    if (this.rotateTimer) {
      clearTimeout(this.rotateTimer);
      this.rotateTimer = null;
    }
    if (this.finishResolve) {
      const r = this.finishResolve;
      this.finishResolve = null;
      r();
    }
    // Flush nốt segment còn dở để không mất dữ liệu khi dừng cưỡng bức.
    this.segmenter.flush();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.removeAllListeners(); // gỡ trước khi đóng để handleClose không chạy nữa
      // Đóng một socket đang connecting phát 'error' ("closed before established");
      // giữ một handler nuốt để không thành unhandled error.
      ws.on('error', () => {});
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
    if (finalState) this.emitState(finalState);
  }

  private emitState(s: ASRState): void {
    if (this._state === s) return;
    this._state = s;
    this.cb.onStateChange?.(s);
  }
}
