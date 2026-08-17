// Fake Soniox server — WebSocket cục bộ nói ĐÚNG protocol thật, có công tắc
// dựng đủ 6 kịch bản ở mục 3.1 của KE-HOACH-TRIEN-KHAI.md.
//
// Vì sao tồn tại: không có nó thì test phải gọi API thật (tốn tiền, chậm, phụ
// thuộc mạng) và những tình huống quan trọng nhất — rớt mạng, quá hạn mức,
// chạm trần phiên — KHÔNG dựng được. Đây chính là lý do protocol sai của v1
// chưa bao giờ bị phát hiện.
//
// Server này KHÔNG chứa logic nghiệp vụ của app; nó chỉ mô phỏng phía Soniox.

import { WebSocketServer, WebSocket, type RawData } from 'ws';
import type { AddressInfo } from 'node:net';
import {
  DEFAULT_ERROR_CODES,
  type SonioxConfig,
  type SonioxErrorType,
  type SonioxServerMessage,
  type SonioxToken,
} from './protocol.js';

// ── Kịch bản ────────────────────────────────────────────────────────────────

/** (1) Phát token final/non-final theo kịch bản định sẵn. FR-06, FR-07. */
export interface ScriptScenario {
  type: 'script';
  /** Mỗi phần tử là một lô token gửi trong một bản tin. */
  batches: SonioxToken[][];
  /**
   * 'onAudio' (mặc định): mỗi frame audio nhận được đẩy ra lô kế tiếp — bám
   * nhịp client, dễ kiểm soát trong test.
   * 'immediate': gửi hết mọi lô ngay sau config, cách nhau `batchDelayMs`.
   */
  emit?: 'onAudio' | 'immediate';
  batchDelayMs?: number;
  /** Khi client gửi frame rỗng thì trả {finished:true} rồi đóng. Mặc định true. */
  finishOnEnd?: boolean;
}

/** (2) Đóng kết nối đột ngột giữa chừng. FR-09, BB-3, BB-5. */
export interface AbruptCloseScenario {
  type: 'abrupt_close';
  /** Đóng sau khi nhận đủ N frame audio. Bỏ trống + afterMs trống → đóng ngay khi mở. */
  afterFrames?: number;
  /** Đóng sau N ms kể từ lúc mở. */
  afterMs?: number;
  /**
   * true (mặc định): terminate() — không bắt tay đóng, mô phỏng rớt mạng thật.
   * false: close() sạch với mã tuỳ chọn.
   */
  hard?: boolean;
  code?: number;
}

/** (3) Trả error_code với từng error_type. Bảng 2.5. */
export interface ErrorScenario {
  type: 'error';
  errorType: SonioxErrorType;
  errorCode?: number;
  message?: string;
  /** Trả lỗi sau N ms kể từ khi nhận config. Mặc định 0. */
  afterMs?: number;
  /** Đóng kết nối sau khi gửi lỗi. Mặc định true. */
  closeAfter?: boolean;
}

/** (4) Im lặng không phản hồi sau khi nhận config. Dùng test timeout kết nối. */
export interface SilentScenario {
  type: 'silent';
}

/** (5) Trả finished:true rồi đóng. FR-11. */
export interface FinishScenario {
  type: 'finish';
  /** Lô token gửi trước khi báo finished (tuỳ chọn). */
  batches?: SonioxToken[][];
  /**
   * true: gửi finished ngay sau config (không chờ frame rỗng).
   * false (mặc định): chờ client gửi frame rỗng rồi mới finished — giống thật.
   */
  immediate?: boolean;
}

/** (6) Đếm và kiểm tra byte audio nhận được. FR-03. */
export interface CountBytesScenario {
  type: 'count_bytes';
  /** Khi nhận frame rỗng thì trả finished rồi đóng. Mặc định true. */
  finishOnEnd?: boolean;
}

/**
 * Ghép nhiều kịch bản theo THỨ TỰ KẾT NỐI: kết nối thứ i dùng scenarios[i].
 * Vượt quá số phần tử thì dùng `fallback`. Đây là cách dựng test reconnect
 * (đóng vài lần rồi cho nối được) mà không cần điều khiển tay từng lần.
 */
export interface SequenceScenario {
  type: 'sequence';
  scenarios: Scenario[];
  fallback?: Scenario;
}

export type Scenario =
  | ScriptScenario
  | AbruptCloseScenario
  | ErrorScenario
  | SilentScenario
  | FinishScenario
  | CountBytesScenario
  | SequenceScenario;

// ── Nội quan (introspection) ────────────────────────────────────────────────

export interface ConnectionInfo {
  index: number;
  /** Tổng byte audio (binary, khác rỗng) nhận được ở kết nối này. */
  audioBytes: number;
  /** Số frame audio (binary, khác rỗng). */
  audioFrames: number;
  /** Config JSON client gửi lên (null nếu chưa gửi). */
  config: SonioxConfig | null;
  /** Đã nhận frame rỗng (tín hiệu kết thúc stream) chưa. */
  receivedEmptyFrame: boolean;
  /** Số frame có độ dài lẻ — s16le phải chẵn byte; >0 là dấu hiệu sai định dạng. */
  oddLengthFrames: number;
}

export interface FakeSonioxOptions {
  scenario?: Scenario;
  /** Cổng cố định; mặc định 0 = cổng ephemeral (khuyến nghị cho test song song). */
  port?: number;
  host?: string;
}

interface ConnState {
  info: ConnectionInfo;
  scenario: Scenario;
  scriptCursor: number;
  timers: Set<ReturnType<typeof setTimeout>>;
  closed: boolean;
}

export class FakeSonioxServer {
  private wss: WebSocketServer | null = null;
  private scenario: Scenario;
  private readonly port: number;
  private readonly host: string;
  private readonly sockets = new Map<WebSocket, ConnState>();

  /** Nội quan tổng hợp qua mọi kết nối kể từ lần reset gần nhất. */
  public readonly connections: ConnectionInfo[] = [];
  public connectionCount = 0;

  constructor(options: FakeSonioxOptions = {}) {
    this.scenario = options.scenario ?? { type: 'silent' };
    this.port = options.port ?? 0;
    this.host = options.host ?? '127.0.0.1';
  }

  /** Đổi kịch bản cho các kết nối MỚI (kết nối đang mở không đổi). */
  setScenario(scenario: Scenario): void {
    this.scenario = scenario;
  }

  /** Xoá bộ đếm nội quan; server vẫn chạy. */
  reset(): void {
    this.connections.length = 0;
    this.connectionCount = 0;
  }

  get totalAudioBytes(): number {
    return this.connections.reduce((s, c) => s + c.audioBytes, 0);
  }

  get totalAudioFrames(): number {
    return this.connections.reduce((s, c) => s + c.audioFrames, 0);
  }

  /** Config của kết nối gần nhất đã nhận config (tiện cho test). */
  get lastConfig(): SonioxConfig | null {
    for (let i = this.connections.length - 1; i >= 0; i--) {
      const c = this.connections[i];
      if (c && c.config) return c.config;
    }
    return null;
  }

  get url(): string {
    const wss = this.wss;
    if (!wss) throw new Error('Server chưa start.');
    const addr = wss.address() as AddressInfo;
    return `ws://${this.host}:${addr.port}/transcribe-websocket`;
  }

  get boundPort(): number {
    const wss = this.wss;
    if (!wss) throw new Error('Server chưa start.');
    return (wss.address() as AddressInfo).port;
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const wss = new WebSocketServer({ host: this.host, port: this.port });
      wss.on('error', reject);
      wss.on('listening', () => {
        wss.off('error', reject);
        wss.on('connection', (ws) => this.onConnection(ws));
        resolve();
      });
      this.wss = wss;
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      const wss = this.wss;
      if (!wss) return resolve();
      // Huỷ mọi timer + đóng mọi socket trước khi đóng server.
      for (const [ws, st] of this.sockets) {
        for (const t of st.timers) clearTimeout(t);
        st.timers.clear();
        st.closed = true;
        try {
          ws.terminate();
        } catch {
          /* ignore */
        }
      }
      this.sockets.clear();
      wss.close(() => {
        this.wss = null;
        resolve();
      });
    });
  }

  // ── Xử lý một kết nối ──────────────────────────────────────────────────────

  private onConnection(ws: WebSocket): void {
    const index = this.connectionCount++;
    const scenario = this.resolveScenario(index);
    const info: ConnectionInfo = {
      index,
      audioBytes: 0,
      audioFrames: 0,
      config: null,
      receivedEmptyFrame: false,
      oddLengthFrames: 0,
    };
    this.connections.push(info);

    const state: ConnState = {
      info,
      scenario,
      scriptCursor: 0,
      timers: new Set(),
      closed: false,
    };
    this.sockets.set(ws, state);

    ws.on('close', () => {
      state.closed = true;
      for (const t of state.timers) clearTimeout(t);
      state.timers.clear();
      this.sockets.delete(ws);
    });
    ws.on('error', () => {
      /* nuốt lỗi socket để test không văng; trạng thái đã theo dõi qua close */
    });

    // abrupt_close không có điều kiện chờ → đóng ngay khi vừa mở.
    if (
      scenario.type === 'abrupt_close' &&
      scenario.afterFrames === undefined &&
      scenario.afterMs === undefined
    ) {
      this.closeAbrupt(ws, state, scenario);
      return;
    }
    if (scenario.type === 'abrupt_close' && scenario.afterMs !== undefined) {
      this.later(state, () => this.closeAbrupt(ws, state, scenario), scenario.afterMs);
    }

    ws.on('message', (data: RawData, isBinary: boolean) => {
      this.onMessage(ws, state, data, isBinary);
    });
  }

  private resolveScenario(index: number): Scenario {
    const top = this.scenario;
    if (top.type !== 'sequence') return top;
    const picked = top.scenarios[index];
    if (picked) return picked;
    return top.fallback ?? { type: 'silent' };
  }

  private onMessage(ws: WebSocket, state: ConnState, data: RawData, isBinary: boolean): void {
    if (state.closed) return;

    if (!isBinary) {
      // Bản tin text = config (bản tin JSON đầu tiên).
      this.onConfig(ws, state, data.toString());
      return;
    }

    const buf = toBuffer(data);
    if (buf.length === 0) {
      // Frame rỗng = tín hiệu kết thúc stream.
      state.info.receivedEmptyFrame = true;
      this.onEndOfStream(ws, state);
      return;
    }

    // Frame audio thật.
    if (buf.length % 2 !== 0) state.info.oddLengthFrames++;
    state.info.audioBytes += buf.length;
    state.info.audioFrames++;
    this.onAudioFrame(ws, state);
  }

  private onConfig(ws: WebSocket, state: ConnState, text: string): void {
    try {
      state.info.config = JSON.parse(text) as SonioxConfig;
    } catch {
      state.info.config = null;
    }

    const s = state.scenario;
    switch (s.type) {
      case 'error':
        this.later(
          state,
          () => this.sendError(ws, state, s),
          s.afterMs ?? 0,
        );
        break;
      case 'finish':
        if (s.immediate) {
          for (const batch of s.batches ?? []) this.send(ws, { tokens: batch });
          this.sendFinished(ws, state);
        }
        break;
      case 'script':
        if ((s.emit ?? 'onAudio') === 'immediate') {
          // Lô đầu cũng chờ batchDelayMs (mặc định 0 = gửi ngay). batchDelayMs là
          // khoảng cách giữa các lô, tính từ config cho lô đầu.
          let delay = s.batchDelayMs ?? 0;
          for (const batch of s.batches) {
            const capture = batch;
            this.later(state, () => this.send(ws, { tokens: capture }), delay);
            delay += s.batchDelayMs ?? 0;
          }
        }
        break;
      case 'silent':
      case 'count_bytes':
      case 'abrupt_close':
      case 'sequence':
        // Không phản hồi khi nhận config.
        break;
    }
  }

  private onAudioFrame(ws: WebSocket, state: ConnState): void {
    const s = state.scenario;

    if (s.type === 'abrupt_close' && s.afterFrames !== undefined) {
      if (state.info.audioFrames >= s.afterFrames) this.closeAbrupt(ws, state, s);
      return;
    }

    if (s.type === 'script' && (s.emit ?? 'onAudio') === 'onAudio') {
      const batch = s.batches[state.scriptCursor];
      if (batch) {
        state.scriptCursor++;
        this.send(ws, { tokens: batch });
      }
    }
    // count_bytes / finish / silent / error: không phản hồi theo từng frame.
  }

  private onEndOfStream(ws: WebSocket, state: ConnState): void {
    const s = state.scenario;
    switch (s.type) {
      case 'script':
        if (s.finishOnEnd ?? true) this.sendFinished(ws, state);
        break;
      case 'count_bytes':
        if (s.finishOnEnd ?? true) this.sendFinished(ws, state);
        break;
      case 'finish':
        // finish không-immediate: chờ frame rỗng rồi mới finished.
        if (!s.immediate) {
          for (const batch of s.batches ?? []) this.send(ws, { tokens: batch });
          this.sendFinished(ws, state);
        }
        break;
      case 'silent':
      case 'error':
      case 'abrupt_close':
      case 'sequence':
        break;
    }
  }

  // ── Gửi / đóng ──────────────────────────────────────────────────────────────

  private send(ws: WebSocket, msg: SonioxServerMessage): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  private sendFinished(ws: WebSocket, state: ConnState): void {
    this.send(ws, { finished: true });
    // Đóng sạch sau khi báo finished (server thật đóng sau finished).
    this.later(state, () => {
      if (ws.readyState === WebSocket.OPEN) ws.close(1000);
    }, 0);
  }

  private sendError(ws: WebSocket, state: ConnState, s: ErrorScenario): void {
    this.send(ws, {
      error_type: s.errorType,
      error_code: s.errorCode ?? DEFAULT_ERROR_CODES[s.errorType],
      error_message: s.message ?? `fake: ${s.errorType}`,
    });
    if (s.closeAfter ?? true) {
      this.later(state, () => {
        if (ws.readyState === WebSocket.OPEN) ws.close(1000);
      }, 0);
    }
  }

  private closeAbrupt(ws: WebSocket, state: ConnState, s: AbruptCloseScenario): void {
    if (state.closed) return;
    if (s.hard ?? true) {
      ws.terminate();
    } else {
      ws.close(s.code ?? 1006);
    }
  }

  /** setTimeout có theo dõi để stop()/close() huỷ được — không callback nào chạy sau stop. */
  private later(state: ConnState, fn: () => void, ms: number): void {
    const t = setTimeout(() => {
      state.timers.delete(t);
      if (!state.closed) fn();
    }, ms);
    state.timers.add(t);
  }
}

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data as ArrayBuffer);
}
