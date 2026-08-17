// Thu âm ở renderer: mic và/hoặc audio hệ thống → AudioWorklet (Float32 → Int16)
// → khối PCM đẩy lên main. Nhiều nguồn được TRỘN bằng cách nối cùng vào một
// worklet node (Web Audio cộng tín hiệu ở đầu vào).
//
// Cạm bẫy v1 (đừng lặp lại): v1 gọi stream.getTracks().stop() NGAY sau khi bắt
// đầu recorder nên không thu được gì. Ở đây track chỉ bị dừng trong stop().
//
// Sự thật theo nền tảng (FR-02): audio hệ thống chạy được trên Windows (loopback
// do main cấp qua setDisplayMediaRequestHandler); macOS cần thiết bị ảo, Linux
// dùng nguồn .monitor. Nếu lấy không được thì LÙI VỀ mic và BÁO RÕ cho UI —
// không im lặng ghi thiếu.

export type CaptureSource = 'mic' | 'system' | 'both';

export interface CaptureDeps {
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  /** Lấy audio hệ thống (loopback / màn hình). Thiếu → coi như không hỗ trợ. */
  getDisplayMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createAudioContext: (sampleRate: number) => AudioContext;
  createWorkletNode: (ctx: AudioContext, name: string) => AudioWorkletNode;
  workletUrl: string;
  workletName?: string;
}

export interface CaptureOptions {
  sampleRate?: number;
}

/** Nguồn nào thực sự thu được — để UI báo rõ (ví dụ "system audio không có, chỉ mic"). */
export interface CaptureStatus {
  mic: boolean;
  system: boolean;
}

export class AudioCapture {
  private ctx: AudioContext | null = null;
  private streams: MediaStream[] = [];
  private node: AudioWorkletNode | null = null;
  private readonly sampleRate: number;
  private readonly workletName: string;

  constructor(
    private readonly deps: CaptureDeps,
    opts: CaptureOptions = {},
  ) {
    this.sampleRate = opts.sampleRate ?? 16000;
    this.workletName = deps.workletName ?? 'pcm-worklet';
  }

  get isCapturing(): boolean {
    return this.ctx !== null;
  }

  getTracks(): MediaStreamTrack[] {
    return this.streams.flatMap((s) => s.getTracks());
  }

  /** Xin nguồn theo `source`, dựng đồ thị audio (trộn nhiều nguồn), bắt đầu phát
   *  khối PCM qua `onChunk`. Trả về nguồn nào thực sự thu được. */
  async start(onChunk: (pcm: ArrayBuffer) => void, source: CaptureSource = 'mic'): Promise<CaptureStatus> {
    if (this.isCapturing) throw new Error('Đang thu âm rồi. Dừng phiên hiện tại trước khi bắt đầu lại.');

    const wantMic = source === 'mic' || source === 'both';
    const wantSystem = source === 'system' || source === 'both';
    const status: CaptureStatus = { mic: false, system: false };
    const streams: MediaStream[] = [];

    if (wantMic) {
      const mic = await this.deps.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      streams.push(mic);
      status.mic = true;
    }

    if (wantSystem && this.deps.getDisplayMedia) {
      try {
        const sys = await this.deps.getDisplayMedia({ audio: true, video: false });
        // Chỉ giữ audio; dừng ngay track video (nếu có) để không quay màn hình.
        for (const v of sys.getVideoTracks()) v.stop();
        if (sys.getAudioTracks().length > 0) {
          streams.push(sys);
          status.system = true;
        }
      } catch {
        status.system = false; // không có loopback / bị từ chối → lùi về mic, UI báo
      }
    }

    if (streams.length === 0) {
      throw new Error('Không lấy được nguồn audio nào để ghi.');
    }

    this.streams = streams;
    this.ctx = this.deps.createAudioContext(this.sampleRate);
    await this.ctx.audioWorklet.addModule(this.deps.workletUrl);
    this.node = this.deps.createWorkletNode(this.ctx, this.workletName);
    this.node.port.onmessage = (ev: MessageEvent): void => onChunk(ev.data as ArrayBuffer);

    // Nối MỌI nguồn vào cùng node → Web Audio cộng tín hiệu (trộn mic + hệ thống).
    for (const stream of streams) {
      this.ctx.createMediaStreamSource(stream).connect(this.node);
    }
    this.node.connect(this.ctx.destination);
    // KHÔNG dừng track ở đây — đó chính là bug v1.
    return status;
  }

  /** Dừng: giải phóng HẾT track của MỌI nguồn, gỡ node, đóng context. */
  async stop(): Promise<void> {
    for (const track of this.getTracks()) track.stop();
    this.streams = [];
    if (this.node) {
      this.node.port.onmessage = null;
      this.node.disconnect();
      this.node = null;
    }
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx) await ctx.close();
  }
}
