import { describe, it, expect, afterEach } from 'vitest';
import { WebSocket } from 'ws';
import { FakeSonioxServer } from '../fake-soniox/index.js';
import type {
  SonioxConfig,
  SonioxServerMessage,
  SonioxErrorMessage,
  SonioxTokensMessage,
  SonioxFinishedMessage,
} from '../fake-soniox/protocol.js';

// Fake server phải tự test được chính nó (yêu cầu mục 3.1). Đây là bộ đó:
// khẳng định từng công tắc kịch bản hành xử đúng protocol thật.

const CONFIG: SonioxConfig = {
  api_key: 'fake-key',
  model: 'stt-rt-v5',
  audio_format: 'pcm_s16le',
  sample_rate: 16000,
  num_channels: 1,
  enable_speaker_diarization: true,
};

/** Client WS tối giản để lái fake server và thu bản tin. */
class Client {
  readonly messages: SonioxServerMessage[] = [];
  closeCode: number | null = null;
  private readonly ws: WebSocket;
  readonly opened: Promise<void>;
  readonly closed: Promise<void>;

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on('message', (data, isBinary) => {
      if (!isBinary) this.messages.push(JSON.parse(data.toString()) as SonioxServerMessage);
    });
    this.opened = new Promise((res, rej) => {
      this.ws.once('open', () => res());
      this.ws.once('error', rej);
    });
    this.closed = new Promise((res) => {
      this.ws.once('close', (code) => {
        this.closeCode = code;
        res();
      });
    });
  }

  sendConfig(cfg: SonioxConfig = CONFIG): void {
    this.ws.send(JSON.stringify(cfg));
  }
  sendAudio(bytes: number): void {
    this.ws.send(Buffer.alloc(bytes)); // binary frame
  }
  sendRaw(buf: Buffer): void {
    this.ws.send(buf);
  }
  sendEmpty(): void {
    this.ws.send(Buffer.alloc(0)); // frame rỗng = kết thúc stream
  }
  close(): void {
    this.ws.close();
  }

  async waitFor(pred: () => boolean, timeoutMs = 3000): Promise<void> {
    const start = Date.now();
    while (!pred()) {
      if (Date.now() - start > timeoutMs) throw new Error('waitFor quá hạn');
      await sleep(10);
    }
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let server: FakeSonioxServer;
afterEach(async () => {
  await server?.stop();
});

async function boot(opts: ConstructorParameters<typeof FakeSonioxServer>[0]): Promise<FakeSonioxServer> {
  server = new FakeSonioxServer(opts);
  await server.start();
  return server;
}

describe('fake Soniox — kịch bản (1) phát token theo script', () => {
  it('mỗi frame audio đẩy ra một lô token; frame rỗng → finished (FR-06/07/11)', async () => {
    await boot({
      scenario: {
        type: 'script',
        emit: 'onAudio',
        batches: [
          [{ text: 'Xin', is_final: true, speaker: '1' }],
          [{ text: ' chào', is_final: true, speaker: '1' }],
        ],
      },
    });
    const c = new Client(server.url);
    await c.opened;
    c.sendConfig();
    c.sendAudio(320);
    await c.waitFor(() => c.messages.length >= 1);
    c.sendAudio(320);
    await c.waitFor(() => c.messages.length >= 2);
    c.sendEmpty();
    await c.closed;

    const tokenMsgs = c.messages.filter((m): m is SonioxTokensMessage => 'tokens' in m);
    expect(tokenMsgs).toHaveLength(2);
    expect(tokenMsgs[0]!.tokens[0]!.text).toBe('Xin');
    expect(c.messages.some((m) => (m as SonioxFinishedMessage).finished === true)).toBe(true);
    expect(c.closeCode).toBe(1000);
  });

  it('emit "immediate" gửi hết lô ngay sau config', async () => {
    await boot({
      scenario: {
        type: 'script',
        emit: 'immediate',
        batches: [
          [{ text: 'a', is_final: false, speaker: '1' }],
          [{ text: 'ab', is_final: true, speaker: '1' }],
        ],
      },
    });
    const c = new Client(server.url);
    await c.opened;
    c.sendConfig();
    await c.waitFor(() => c.messages.length >= 2);
    const first = c.messages[0] as SonioxTokensMessage;
    expect(first.tokens[0]!.is_final).toBe(false);
  });
});

describe('fake Soniox — kịch bản (2) đóng đột ngột', () => {
  it('đóng ngay khi mở (không config được) — mô phỏng rớt mạng (BB-3)', async () => {
    await boot({ scenario: { type: 'abrupt_close' } });
    const c = new Client(server.url);
    await c.opened;
    await c.closed; // đóng mà không cần gửi gì
    expect(c.messages).toHaveLength(0);
  });

  it('đóng sau N frame audio', async () => {
    await boot({ scenario: { type: 'abrupt_close', afterFrames: 2 } });
    const c = new Client(server.url);
    await c.opened;
    c.sendConfig();
    c.sendAudio(320);
    c.sendAudio(320);
    await c.closed;
    expect(server.totalAudioFrames).toBe(2);
  });
});

describe('fake Soniox — kịch bản (3) trả từng error_type (bảng 2.5)', () => {
  const cases = [
    ['unauthenticated', 401],
    ['limit_exceeded', 429],
    ['service_unavailable', 503],
    ['request_timeout', 408],
    ['max_duration_reached', 400],
    ['api_key_budget_exhausted', 402],
  ] as const;

  for (const [errorType, code] of cases) {
    it(`gửi {error_type:"${errorType}"} rồi đóng`, async () => {
      await boot({ scenario: { type: 'error', errorType } });
      const c = new Client(server.url);
      await c.opened;
      c.sendConfig();
      await c.waitFor(() => c.messages.length >= 1);
      await c.closed;
      const err = c.messages[0] as SonioxErrorMessage;
      expect(err.error_type).toBe(errorType);
      expect(err.error_code).toBe(code);
      expect(typeof err.error_message).toBe('string');
    });
  }
});

describe('fake Soniox — kịch bản (4) im lặng sau config', () => {
  it('nhận config nhưng không phản hồi (dựng test timeout)', async () => {
    await boot({ scenario: { type: 'silent' } });
    const c = new Client(server.url);
    await c.opened;
    c.sendConfig();
    await sleep(300);
    expect(c.messages).toHaveLength(0);
    expect(server.lastConfig?.model).toBe('stt-rt-v5'); // config vẫn được nhận
  });
});

describe('fake Soniox — kịch bản (5) finished rồi đóng (FR-11)', () => {
  it('immediate: finished ngay sau config', async () => {
    await boot({ scenario: { type: 'finish', immediate: true } });
    const c = new Client(server.url);
    await c.opened;
    c.sendConfig();
    await c.closed;
    expect((c.messages.at(-1) as SonioxFinishedMessage).finished).toBe(true);
    expect(c.closeCode).toBe(1000);
  });

  it('không-immediate: chờ frame rỗng rồi mới finished', async () => {
    await boot({ scenario: { type: 'finish' } });
    const c = new Client(server.url);
    await c.opened;
    c.sendConfig();
    await sleep(150);
    expect(c.messages).toHaveLength(0);
    c.sendEmpty();
    await c.closed;
    expect((c.messages.at(-1) as SonioxFinishedMessage).finished).toBe(true);
  });
});

describe('fake Soniox — kịch bản (6) đếm byte audio (FR-03)', () => {
  it('đếm đúng tổng byte và số frame; báo frame lẻ byte', async () => {
    await boot({ scenario: { type: 'count_bytes' } });
    const c = new Client(server.url);
    await c.opened;
    c.sendConfig();
    c.sendAudio(320);
    c.sendAudio(160);
    c.sendRaw(Buffer.alloc(3)); // lẻ byte — sai định dạng s16le
    await c.waitFor(() => server.totalAudioFrames === 3);
    c.sendEmpty();
    await c.closed;

    expect(server.totalAudioBytes).toBe(320 + 160 + 3);
    expect(server.totalAudioFrames).toBe(3);
    expect(server.connections[0]!.oddLengthFrames).toBe(1);
    expect((c.messages.at(-1) as SonioxFinishedMessage).finished).toBe(true);
  });
});

describe('fake Soniox — sequence (dựng test reconnect)', () => {
  it('đóng 2 lần đầu rồi cho nối được (TC-RC-001/005)', async () => {
    await boot({
      scenario: {
        type: 'sequence',
        scenarios: [
          { type: 'abrupt_close' },
          { type: 'abrupt_close' },
          { type: 'finish', immediate: true },
        ],
      },
    });

    // Lần 1 và 2 bị đóng ngay.
    for (let i = 0; i < 2; i++) {
      const c = new Client(server.url);
      await c.opened;
      await c.closed;
      expect(c.messages).toHaveLength(0);
    }
    // Lần 3 nối được, nhận finished.
    const c3 = new Client(server.url);
    await c3.opened;
    c3.sendConfig();
    await c3.closed;
    expect((c3.messages.at(-1) as SonioxFinishedMessage).finished).toBe(true);
    expect(server.connectionCount).toBe(3);
  });
});

describe('fake Soniox — vòng đời server', () => {
  it('sau stop() không còn callback nào chạy (huỷ hết timer)', async () => {
    await boot({ scenario: { type: 'error', errorType: 'internal_error', afterMs: 200 } });
    const c = new Client(server.url);
    await c.opened;
    c.sendConfig();
    await server.stop(); // stop TRƯỚC khi timer 200ms kịp bắn
    await sleep(300);
    expect(c.messages).toHaveLength(0); // lỗi không bao giờ được gửi
  });

  it('reset() xoá bộ đếm nội quan', async () => {
    await boot({ scenario: { type: 'count_bytes' } });
    const c = new Client(server.url);
    await c.opened;
    c.sendConfig();
    c.sendAudio(100);
    await c.waitFor(() => server.totalAudioBytes === 100);
    server.reset();
    expect(server.totalAudioBytes).toBe(0);
    expect(server.connectionCount).toBe(0);
  });
});
