import { describe, it, expect, afterEach, vi } from 'vitest';
import { WhisperASR, HttpTranscriber, pcmToWav, type Transcriber } from '../../electron/main/asr/whisper.js';
import type { ASRCallbacks, Segment, ASRState } from '../../electron/main/asr/types.js';

// Provider ASR local Whisper: buffer PCM theo cửa sổ → gói WAV → transcribe (batch)
// → phát segment. Không streaming token, không diarization (mọi segment "1").

interface Rec {
  segments: Segment[];
  states: ASRState[];
  errors: string[];
}
function harness(transcribe: Transcriber['transcribe'], windowMs = 100000): { asr: WhisperASR; rec: Rec; calls: Buffer[] } {
  const rec: Rec = { segments: [], states: [], errors: [] };
  const calls: Buffer[] = [];
  const callbacks: ASRCallbacks = {
    onSegment: (s) => rec.segments.push(s),
    onStateChange: (s) => rec.states.push(s),
    onError: (e) => rec.errors.push(e.message),
  };
  const asr = new WhisperASR({
    transcriber: {
      transcribe: async (wav) => {
        calls.push(wav);
        return transcribe(wav);
      },
    },
    callbacks,
    windowMs, // lớn → không tự flush theo timer; ta flush bằng stop()
  });
  return { asr, rec, calls };
}

// 100 ms audio PCM s16le 16 kHz = 3200 byte.
const chunk = (ms: number): Buffer => Buffer.alloc(ms * 32);

describe('WhisperASR', () => {
  it('start → listening', async () => {
    const { asr, rec } = harness(async () => '');
    await asr.start();
    expect(asr.state).toBe('listening');
    expect(rec.states).toContain('listening');
  });

  it('stop flush buffer → transcribe WAV, phát 1 segment với timestamp đúng', async () => {
    const { asr, rec, calls } = harness(async () => 'xin chào mọi người');
    await asr.start();
    asr.pushAudio(chunk(500)); // 500 ms
    await asr.stop();
    expect(calls).toHaveLength(1);
    // Đầu vào transcribe là WAV hợp lệ (RIFF/WAVE).
    expect(calls[0]!.toString('ascii', 0, 4)).toBe('RIFF');
    expect(calls[0]!.toString('ascii', 8, 12)).toBe('WAVE');
    expect(rec.segments).toHaveLength(1);
    expect(rec.segments[0]).toMatchObject({ speakerId: '1', text: 'xin chào mọi người', startMs: 0, endMs: 500 });
    expect(asr.state).toBe('finished');
  });

  it('nhiều cửa sổ → baseMs cộng dồn (timestamp liên tục)', async () => {
    let n = 0;
    const { asr, rec } = harness(async () => `câu ${n++}`, 100000);
    await asr.start();
    asr.pushAudio(chunk(300));
    await asr.flush(); // cửa sổ 1: 0–300
    asr.pushAudio(chunk(200));
    await asr.stop(); // cửa sổ 2: 300–500
    expect(rec.segments.map((s) => [s.startMs, s.endMs])).toEqual([
      [0, 300],
      [300, 500],
    ]);
  });

  it('transcribe trả rỗng → không tạo segment', async () => {
    const { asr, rec } = harness(async () => '   ');
    await asr.start();
    asr.pushAudio(chunk(300));
    await asr.stop();
    expect(rec.segments).toHaveLength(0);
  });

  it('transcribe lỗi → onError, KHÔNG crash, vẫn kết thúc sạch', async () => {
    const { asr, rec } = harness(async () => {
      throw new Error('server down');
    });
    await asr.start();
    asr.pushAudio(chunk(300));
    await asr.stop();
    expect(rec.errors.length).toBeGreaterThanOrEqual(1);
    expect(asr.state).toBe('finished');
  });

  it('BB-4: sau stop, pushAudio bị bỏ qua, không transcribe thêm', async () => {
    const { asr, calls } = harness(async () => 'x');
    await asr.start();
    await asr.stop();
    asr.pushAudio(chunk(300));
    await asr.flush();
    expect(calls).toHaveLength(0); // không có gì để transcribe (buffer rỗng, đã stop)
  });

  it('pcmToWav dựng WAV 16 kHz mono s16le hợp lệ', () => {
    const wav = pcmToWav(Buffer.alloc(3200), 16000);
    expect(wav.length).toBe(44 + 3200);
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt32LE(24)).toBe(16000); // sample rate
    expect(wav.readUInt16LE(34)).toBe(16); // bits
    expect(wav.readUInt32LE(40)).toBe(3200); // data size
  });
});

// P1: transcribe chậm/treo không được để buffer phình vô hạn. Vượt trần thì bỏ
// audio cũ nhất + báo dropped (như Soniox), timestamp không lùi.
describe('WhisperASR backpressure (P1)', () => {
  it('transcribe treo + đẩy audio vượt trần → bỏ audio cũ, báo onDroppedAudio', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    const rec = { dropped: 0, segments: [] as Segment[] };
    const asr = new WhisperASR({
      transcriber: {
        transcribe: async () => {
          calls++;
          if (calls === 1) await gate; // lần đầu treo để buffer dồn lại
          return 'x';
        },
      },
      callbacks: {
        onSegment: (s) => rec.segments.push(s),
        onDroppedAudio: (b) => (rec.dropped += b),
      },
      windowMs: 100000, // ngưỡng tự-flush rất cao → không tự chạy timer
      maxBufferedBytes: 6400, // ~200 ms audio
    });
    await asr.start();
    asr.pushAudio(chunk(100)); // 3200 byte
    const flushing = asr.flush(); // rút vào transcribe (đang treo)
    for (let i = 0; i < 10; i++) asr.pushAudio(chunk(100)); // 32000 byte >> trần

    expect(rec.dropped).toBeGreaterThan(0); // đã bỏ audio cũ, không phình

    release();
    await flushing;
    await asr.stop();
    // Timestamp không lùi (mỗi segment endMs ≥ startMs; startMs không giảm dần).
    let prev = -1;
    for (const s of rec.segments) {
      expect(s.endMs).toBeGreaterThanOrEqual(s.startMs);
      expect(s.startMs).toBeGreaterThanOrEqual(prev);
      prev = s.startMs;
    }
    expect(asr.state).toBe('finished');
  });
});

describe('HttpTranscriber', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('POST multipart file+model, trả về text', async () => {
    let captured: { url: string; init: RequestInit } | null = null;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      captured = { url, init };
      return new Response(JSON.stringify({ text: 'xin chào' }), { status: 200 });
    });

    const t = new HttpTranscriber({ endpoint: 'http://localhost:8000/v1/audio/transcriptions', model: 'base' });
    const out = await t.transcribe(pcmToWav(Buffer.alloc(3200), 16000));

    expect(out).toBe('xin chào');
    expect(captured!.url).toBe('http://localhost:8000/v1/audio/transcriptions');
    expect(captured!.init.method).toBe('POST');
    const form = captured!.init.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('model')).toBe('base');
    expect(form.get('file')).toBeInstanceOf(Blob);
    // Local mặc định không có key → không gắn Authorization.
    expect((captured!.init.headers as Record<string, string>)['Authorization']).toBeUndefined();
  });

  it('có apiKey → gắn Authorization Bearer', async () => {
    let headers: Record<string, string> = {};
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      headers = init.headers as Record<string, string>;
      return new Response(JSON.stringify({ text: 'x' }), { status: 200 });
    });
    const t = new HttpTranscriber({ endpoint: 'http://h/v1/audio/transcriptions', model: 'm', apiKey: 'sk-1' });
    await t.transcribe(Buffer.alloc(44));
    expect(headers['Authorization']).toBe('Bearer sk-1');
  });

  it('thiếu field text → trả rỗng', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({}), { status: 200 }));
    const t = new HttpTranscriber({ endpoint: 'http://h', model: 'm' });
    expect(await t.transcribe(Buffer.alloc(44))).toBe('');
  });

  it('HTTP lỗi → throw (để WhisperASR chuyển thành onError)', async () => {
    vi.stubGlobal('fetch', async () => new Response('nope', { status: 500 }));
    const t = new HttpTranscriber({ endpoint: 'http://h', model: 'm' });
    await expect(t.transcribe(Buffer.alloc(44))).rejects.toThrow('HTTP 500');
  });
});
