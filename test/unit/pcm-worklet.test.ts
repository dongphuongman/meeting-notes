import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Phase 4 — worklet đổi Float32 → Int16. Test CHÍNH FILE thật (public/pcm-worklet.js)
// bằng cách nạp nó vào một môi trường AudioWorklet giả — không sao chép logic nên
// không lệch. Phủ: biên -1.0/0/+1.0, giá trị tràn, và khối đúng 1600 sample.

const workletPath = join(dirname(fileURLToPath(import.meta.url)), '../../public/pcm-worklet.js');

interface FakePort {
  messages: ArrayBuffer[];
  onmessage: ((ev: { data: ArrayBuffer }) => void) | null;
  postMessage(buf: ArrayBuffer, transfer?: unknown[]): void;
}
interface WorkletProc {
  process(inputs: Float32Array[][]): boolean;
}

function loadWorklet(): { proc: WorkletProc; port: FakePort } {
  const port: FakePort = {
    messages: [],
    onmessage: null,
    postMessage(buf) {
      this.messages.push(buf);
    },
  };
  class Base {
    port = port;
  }
  let Registered: (new () => WorkletProc) | null = null;
  const registerProcessor = (_name: string, cls: new () => WorkletProc): void => {
    Registered = cls;
  };
  const code = readFileSync(workletPath, 'utf8');
  const factory = new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', code) as (
    base: unknown,
    reg: typeof registerProcessor,
    sr: number,
  ) => void;
  factory(Base, registerProcessor, 16000);
  const Ctor = Registered as unknown as new () => WorkletProc;
  if (!Ctor) throw new Error('registerProcessor không được gọi');
  return { proc: new Ctor(), port };
}

const input = (samples: number[]): Float32Array[][] => [[Float32Array.from(samples)]];
const pad = (head: number[], total: number): number[] => head.concat(new Array(total - head.length).fill(0));

describe('pcm-worklet.js — chuyển đổi và đóng khối', () => {
  it('đổi Float32 → Int16 đúng ở biên -1.0, 0, +1.0', () => {
    const { proc, port } = loadWorklet();
    proc.process(input(pad([0, 1, -1], 1600)));
    expect(port.messages).toHaveLength(1);
    const out = new Int16Array(port.messages[0]!);
    expect(out[0]).toBe(0);
    expect(out[1]).toBe(32767); // +1.0 → max
    expect(out[2]).toBe(-32768); // -1.0 → min
  });

  it('kẹp giá trị tràn (>1.0 và <-1.0)', () => {
    const { proc, port } = loadWorklet();
    proc.process(input(pad([2, -2, 5.5, -9], 1600)));
    const out = new Int16Array(port.messages[0]!);
    expect(out[0]).toBe(32767); // 2 → kẹp 1.0
    expect(out[1]).toBe(-32768); // -2 → kẹp -1.0
    expect(out[2]).toBe(32767);
    expect(out[3]).toBe(-32768);
  });

  it('khối phát ra đúng 1600 sample', () => {
    const { proc, port } = loadWorklet();
    proc.process(input(new Array(1600).fill(0)));
    expect(port.messages).toHaveLength(1);
    expect(new Int16Array(port.messages[0]!).length).toBe(1600);
  });

  it('chưa đủ 1600 sample thì chưa phát khối', () => {
    const { proc, port } = loadWorklet();
    proc.process(input(new Array(1599).fill(0)));
    expect(port.messages).toHaveLength(0);
  });

  it('gom qua nhiều lần process cho tới khi đủ một khối', () => {
    const { proc, port } = loadWorklet();
    proc.process(input(new Array(800).fill(0.5)));
    expect(port.messages).toHaveLength(0); // mới 800
    proc.process(input(new Array(800).fill(0.5)));
    expect(port.messages).toHaveLength(1); // đủ 1600
    const out = new Int16Array(port.messages[0]!);
    expect(out[0]).toBe(Math.trunc(0.5 * 0x7fff)); // 16383
  });

  it('3200 sample → 2 khối', () => {
    const { proc, port } = loadWorklet();
    proc.process(input(new Array(3200).fill(0)));
    expect(port.messages).toHaveLength(2);
  });

  it('process trả true (giữ worklet sống) và không văng khi input rỗng', () => {
    const { proc } = loadWorklet();
    expect(proc.process([])).toBe(true);
    expect(proc.process([[]])).toBe(true);
  });
});
