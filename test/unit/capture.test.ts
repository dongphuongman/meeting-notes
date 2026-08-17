import { describe, it, expect, beforeEach } from 'vitest';
import { AudioCapture, type CaptureDeps } from '../../src/audio/capture.js';

// Phase 4 + FR-02 — capture.ts. Tiêm API trình duyệt giả. Trọng tâm: track PHẢI
// còn sống suốt phiên (bug thu âm chết của v1); và thu âm hệ thống trộn với mic,
// lùi về mic khi loopback không có.

interface FakeTrack {
  kind: string;
  readyState: 'live' | 'ended';
  stop(): void;
}
function fakeTrack(kind = 'audio'): FakeTrack {
  return {
    kind,
    readyState: 'live',
    stop() {
      this.readyState = 'ended';
    },
  };
}
function fakeStream(tracks: FakeTrack[]): MediaStream {
  return {
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
  } as unknown as MediaStream;
}

interface FakeNode {
  port: { onmessage: ((ev: { data: ArrayBuffer }) => void) | null };
  disconnected: boolean;
  connect(): void;
  disconnect(): void;
}

interface Harness {
  deps: CaptureDeps;
  micTracks: FakeTrack[];
  systemTracks: FakeTrack[];
  node: FakeNode;
  sourceConnects: () => number;
  ctxClosed: () => boolean;
  systemFails: { value: boolean };
  provideDisplayMedia: boolean;
}

function harness(provideDisplayMedia = true): Harness {
  const micTracks = [fakeTrack()];
  const systemTracks = [fakeTrack()];
  const node: FakeNode = {
    port: { onmessage: null },
    disconnected: false,
    connect() {},
    disconnect() {
      this.disconnected = true;
    },
  };
  let closed = false;
  let connects = 0;
  const systemFails = { value: false };
  const deps: CaptureDeps = {
    getUserMedia: async () => fakeStream(micTracks),
    getDisplayMedia: provideDisplayMedia
      ? async () => {
          if (systemFails.value) throw new Error('no loopback');
          return fakeStream(systemTracks);
        }
      : undefined,
    createAudioContext: () =>
      ({
        sampleRate: 16000,
        audioWorklet: { addModule: async () => {} },
        createMediaStreamSource: () => ({
          connect() {
            connects++;
          },
        }),
        destination: {},
        close: async () => void (closed = true),
      }) as unknown as AudioContext,
    createWorkletNode: () => node as unknown as AudioWorkletNode,
    workletUrl: 'pcm-worklet.js',
  };
  return {
    deps,
    micTracks,
    systemTracks,
    node,
    sourceConnects: () => connects,
    ctxClosed: () => closed,
    systemFails,
    provideDisplayMedia,
  };
}

let h: Harness;
beforeEach(() => {
  h = harness();
});

describe('vòng đời thu âm (mic)', () => {
  it('track còn SỐNG suốt phiên (không dừng ngay sau start — bug v1)', async () => {
    const cap = new AudioCapture(h.deps);
    const status = await cap.start(() => {});
    expect(status).toEqual({ mic: true, system: false });
    expect(cap.isCapturing).toBe(true);
    expect(h.micTracks.every((t) => t.readyState === 'live')).toBe(true);
  });

  it('stop() giải phóng HẾT track và đóng AudioContext', async () => {
    const cap = new AudioCapture(h.deps);
    await cap.start(() => {});
    await cap.stop();
    expect(h.micTracks.every((t) => t.readyState === 'ended')).toBe(true);
    expect(h.ctxClosed()).toBe(true);
    expect(cap.isCapturing).toBe(false);
    expect(cap.getTracks()).toEqual([]);
    expect(h.node.disconnected).toBe(true);
  });

  it('khối PCM từ worklet được chuyển tiếp qua onChunk', async () => {
    const cap = new AudioCapture(h.deps);
    const received: ArrayBuffer[] = [];
    await cap.start((pcm) => received.push(pcm));
    const buf = new ArrayBuffer(3200);
    h.node.port.onmessage!({ data: buf });
    expect(received).toEqual([buf]);
  });

  it('start hai lần → bị từ chối, phiên cũ nguyên vẹn', async () => {
    const cap = new AudioCapture(h.deps);
    await cap.start(() => {});
    await expect(cap.start(() => {})).rejects.toThrow();
    expect(h.micTracks.every((t) => t.readyState === 'live')).toBe(true);
  });

  it('stop() khi chưa thu / hai lần → không lỗi', async () => {
    const cap = new AudioCapture(h.deps);
    await expect(cap.stop()).resolves.toBeUndefined();
    await cap.start(() => {});
    await cap.stop();
    await expect(cap.stop()).resolves.toBeUndefined();
  });
});

describe('thu âm hệ thống + trộn nguồn (FR-02)', () => {
  it('"both": thu cả mic và hệ thống, TRỘN (2 nguồn nối vào worklet)', async () => {
    const cap = new AudioCapture(h.deps);
    const status = await cap.start(() => {}, 'both');
    expect(status).toEqual({ mic: true, system: true });
    expect(h.sourceConnects()).toBe(2); // hai nguồn cùng vào một node = trộn
    expect(cap.getTracks()).toHaveLength(2);
  });

  it('stop() dừng track của CẢ hai nguồn', async () => {
    const cap = new AudioCapture(h.deps);
    await cap.start(() => {}, 'both');
    await cap.stop();
    expect(h.micTracks.every((t) => t.readyState === 'ended')).toBe(true);
    expect(h.systemTracks.every((t) => t.readyState === 'ended')).toBe(true);
  });

  it('"both" nhưng loopback lỗi → lùi về mic, báo system:false (không im lặng ghi thiếu)', async () => {
    h.systemFails.value = true;
    const cap = new AudioCapture(h.deps);
    const status = await cap.start(() => {}, 'both');
    expect(status).toEqual({ mic: true, system: false });
    expect(h.sourceConnects()).toBe(1); // chỉ mic
    expect(cap.isCapturing).toBe(true); // vẫn ghi
  });

  it('dừng track video của nguồn hệ thống ngay (không quay màn hình)', async () => {
    const video = fakeTrack('video');
    h.systemTracks.push(video);
    const cap = new AudioCapture(h.deps);
    await cap.start(() => {}, 'system');
    expect(video.readyState).toBe('ended'); // video bị dừng ngay
  });

  it('không có getDisplayMedia (nền tảng không hỗ trợ) → system:false', async () => {
    const noSys = harness(false);
    const cap = new AudioCapture(noSys.deps);
    const status = await cap.start(() => {}, 'both');
    expect(status).toEqual({ mic: true, system: false });
  });
});
