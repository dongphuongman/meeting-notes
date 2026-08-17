// Provider ASR local: Whisper (whisper.cpp server / faster-whisper-server /
// LocalAI…) qua endpoint OpenAI-compatible `/v1/audio/transcriptions`.
//
// Khác Soniox (streaming WebSocket): Whisper là BATCH. Nên ta buffer PCM theo
// cửa sổ (mặc định 5 s), gói thành WAV, gửi transcribe, rồi phát segment. Không
// có token tạm (partial), không diarization → mọi segment gán người nói "1".
// Audio thô do session ghi WAV; provider này chỉ lo phần nhận dạng (BB-1 vẫn giữ).
//
// `transcriber` được tiêm để test không cần server; production dùng HttpTranscriber.

import type { ASRCallbacks, ASRProvider, ASRState, Segment } from './types.js';

export interface Transcriber {
  transcribe(wav: Buffer): Promise<string>;
}

// Mặc định trỏ tới server Whisper local OpenAI-compatible (faster-whisper-server
// mặc định cổng 8000). Người dùng đổi được trong Cài đặt (whisper.cpp server,
// LocalAI…). Để trống ở Cài đặt thì dùng các giá trị này.
export const DEFAULT_WHISPER_ENDPOINT = 'http://localhost:8000/v1/audio/transcriptions';
export const DEFAULT_WHISPER_MODEL = 'Systran/faster-whisper-small';

export interface HttpTranscriberOptions {
  /** URL đầy đủ tới endpoint `/v1/audio/transcriptions`. */
  endpoint: string;
  model: string;
  /** Server local thường KHÔNG cần key; chỉ gắn Authorization khi có. */
  apiKey?: string;
  timeoutMs?: number;
}

/** Transcriber thật: POST multipart `file`+`model` lên endpoint OpenAI-compatible,
 *  nhận `{ text }`. Adapter ngoài (chạy ở main như HttpLLM) — không unit-test với
 *  server thật; E2E tiêm transcriber giả qua env. */
export class HttpTranscriber implements Transcriber {
  constructor(private readonly opts: HttpTranscriberOptions) {}

  async transcribe(wav: Buffer): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs ?? 60_000);
    try {
      const form = new FormData();
      form.append('model', this.opts.model);
      // Sao chép sang Uint8Array nền ArrayBuffer thường: Buffer (có thể nền
      // SharedArrayBuffer) không khớp kiểu BlobPart.
      form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav');
      const headers: Record<string, string> = {};
      if (this.opts.apiKey) headers['Authorization'] = `Bearer ${this.opts.apiKey}`;

      const res = await fetch(this.opts.endpoint, {
        method: 'POST',
        headers,
        body: form,
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { text?: string };
      return data.text ?? '';
    } finally {
      clearTimeout(timer);
    }
  }
}

export interface WhisperOptions {
  transcriber: Transcriber;
  callbacks: ASRCallbacks;
  sampleRate?: number;
  /** Cứ mỗi ngần này ms audio đã buffer thì transcribe một cửa sổ. */
  windowMs?: number;
  /** Trần byte buffer (P1). Vượt → bỏ audio cũ nhất + báo dropped, chặn phình bộ
   *  nhớ khi endpoint chậm/treo. Mặc định ~4 cửa sổ. */
  maxBufferedBytes?: number;
}

/** Gói PCM s16le mono thành buffer WAV trong bộ nhớ (để gửi lên endpoint). */
export function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const numChannels = 1;
  const bits = 16;
  const byteRate = (sampleRate * numChannels * bits) / 8;
  const blockAlign = (numChannels * bits) / 8;
  const buf = Buffer.alloc(44 + pcm.length);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + pcm.length, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bits, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(pcm.length, 40);
  pcm.copy(buf, 44);
  return buf;
}

export class WhisperASR implements ASRProvider {
  private _state: ASRState = 'idle';
  private stopped = false;
  private buffer: Buffer[] = [];
  private bufferedBytes = 0;
  private baseMs = 0; // BB-5: mốc thời gian cộng dồn qua các cửa sổ
  private flushing: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | null = null;

  private readonly transcriber: Transcriber;
  private readonly cb: ASRCallbacks;
  private readonly sampleRate: number;
  private readonly windowMs: number;
  private readonly maxBufferedBytes: number;

  constructor(opts: WhisperOptions) {
    this.transcriber = opts.transcriber;
    this.cb = opts.callbacks;
    this.sampleRate = opts.sampleRate ?? 16000;
    this.windowMs = opts.windowMs ?? 5000;
    const bytesPerWindow = (this.windowMs * this.sampleRate * 2) / 1000;
    this.maxBufferedBytes = opts.maxBufferedBytes ?? bytesPerWindow * 4;
  }

  /** Byte PCM s16le → ms. 16 kHz mono 16-bit: 32 byte/ms. */
  private bytesToMs(bytes: number): number {
    return (bytes / (this.sampleRate * 2)) * 1000;
  }

  get state(): ASRState {
    return this._state;
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.emitState('listening');
    // Định kỳ transcribe cửa sổ đã buffer.
    const bytesPerWindow = (this.windowMs * this.sampleRate * 2) / 1000;
    this.timer = setInterval(() => {
      if (this.bufferedBytes >= bytesPerWindow) void this.flush();
    }, Math.min(this.windowMs, 1000));
    (this.timer as unknown as { unref?: () => void }).unref?.();
  }

  pushAudio(pcm: Buffer): void {
    if (this.stopped) return;
    this.buffer.push(pcm);
    this.bufferedBytes += pcm.length;
    // P1: transcribe chậm/treo → buffer phình. Bỏ phần CŨ NHẤT vượt trần, tiến
    // baseMs đúng lượng đã bỏ (timestamp cửa sổ sau vẫn khớp mốc thật) và báo
    // dropped như đường Soniox (session cộng vào droppedAudioMs → QĐ-01/QĐ-02).
    if (this.bufferedBytes > this.maxBufferedBytes) {
      let dropped = 0;
      while (this.bufferedBytes > this.maxBufferedBytes && this.buffer.length > 1) {
        const oldest = this.buffer.shift()!;
        this.bufferedBytes -= oldest.length;
        dropped += oldest.length;
      }
      if (dropped > 0) {
        this.baseMs += this.bytesToMs(dropped);
        this.cb.onDroppedAudio?.(dropped);
      }
    }
  }

  /** Transcribe cửa sổ đang buffer (nếu có). Nối tiếp để không chạy chồng. */
  flush(): Promise<void> {
    this.flushing = this.flushing.then(() => this.doFlush());
    return this.flushing;
  }

  private async doFlush(): Promise<void> {
    if (this.buffer.length === 0) return;
    const pcm = Buffer.concat(this.buffer);
    this.buffer = [];
    this.bufferedBytes = 0;
    const windowMs = (pcm.length / (this.sampleRate * 2)) * 1000;
    const startMs = this.baseMs;
    this.baseMs += windowMs;

    let text: string;
    try {
      text = await this.transcriber.transcribe(pcmToWav(pcm, this.sampleRate));
    } catch (e) {
      // Không dừng ghi: audio đã nằm trong WAV. Báo lỗi, cửa sổ sau vẫn chạy.
      this.cb.onError?.({
        message: `Không transcribe được đoạn audio: ${e instanceof Error ? e.message : 'lỗi'}`,
        recoverable: true,
      });
      return;
    }
    const trimmed = text.trim();
    if (trimmed !== '') {
      const seg: Segment = { speakerId: '1', text: trimmed, startMs, endMs: this.baseMs };
      this.cb.onSegment?.(seg);
    }
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    await this.flush(); // transcribe nốt phần còn lại
    this.emitState('finished');
  }

  private emitState(s: ASRState): void {
    if (this._state === s) return;
    this._state = s;
    this.cb.onStateChange?.(s);
  }
}
