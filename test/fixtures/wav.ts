// Tiện ích WAV cho fixture test. PCM s16le / mono / mặc định 16000 Hz — đúng
// định dạng app gửi lên Soniox. KHÔNG phải WAV writer của app (đó là store.ts,
// Phase 1); đây chỉ để dựng và kiểm tra dữ liệu test.

export const SAMPLE_RATE = 16000;
export const BITS_PER_SAMPLE = 16;
export const NUM_CHANNELS = 1;

/** Dựng buffer WAV hợp lệ từ mẫu PCM s16le. */
export function makeWav(samples: Int16Array, sampleRate = SAMPLE_RATE): Buffer {
  const byteRate = (sampleRate * NUM_CHANNELS * BITS_PER_SAMPLE) / 8;
  const blockAlign = (NUM_CHANNELS * BITS_PER_SAMPLE) / 8;
  const dataSize = samples.length * 2;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // kích thước khối fmt
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(NUM_CHANNELS, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(BITS_PER_SAMPLE, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) {
    buf.writeInt16LE(samples[i] ?? 0, 44 + i * 2);
  }
  return buf;
}

/** Một hình sine s16le để làm audio mẫu nghe được (không phải khoảng lặng). */
export function makeSine(seconds: number, freq = 440, sampleRate = SAMPLE_RATE): Int16Array {
  const n = Math.round(seconds * sampleRate);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * 0.6 * 32767);
  }
  return out;
}

export interface WavHeader {
  chunkId: string;
  format: string;
  audioFormat: number;
  numChannels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataSize: number;
}

/** Đọc header WAV để test khẳng định đúng định dạng. */
export function parseWavHeader(buf: Buffer): WavHeader {
  return {
    chunkId: buf.toString('ascii', 0, 4),
    format: buf.toString('ascii', 8, 12),
    audioFormat: buf.readUInt16LE(20),
    numChannels: buf.readUInt16LE(22),
    sampleRate: buf.readUInt32LE(24),
    bitsPerSample: buf.readUInt16LE(34),
    dataSize: buf.readUInt32LE(40),
  };
}
