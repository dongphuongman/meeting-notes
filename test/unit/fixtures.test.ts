import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWavHeader, makeWav, makeSine } from '../fixtures/wav.js';

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), '../fixtures');

describe('fixture WAV 16 kHz', () => {
  it('sample-16k.wav là PCM mono 16 kHz 16-bit hợp lệ', () => {
    const buf = readFileSync(join(fixturesDir, 'audio/sample-16k.wav'));
    const h = parseWavHeader(buf);
    expect(h.chunkId).toBe('RIFF');
    expect(h.format).toBe('WAVE');
    expect(h.audioFormat).toBe(1); // PCM
    expect(h.numChannels).toBe(1);
    expect(h.sampleRate).toBe(16000);
    expect(h.bitsPerSample).toBe(16);
    // dataSize khớp phần còn lại của file.
    expect(h.dataSize).toBe(buf.length - 44);
  });

  it('silence-16k.wav có số byte data chẵn (s16le)', () => {
    const buf = readFileSync(join(fixturesDir, 'audio/silence-16k.wav'));
    expect(parseWavHeader(buf).dataSize % 2).toBe(0);
  });

  it('helper makeWav/makeSine dựng lại header đúng', () => {
    const wav = makeWav(makeSine(0.1, 440));
    const h = parseWavHeader(wav);
    expect(h.sampleRate).toBe(16000);
    expect(h.dataSize).toBe(Math.round(0.1 * 16000) * 2);
  });
});

describe('transcript tiếng Việt NFC vs NFD', () => {
  const nfc = readFileSync(join(fixturesDir, 'transcripts/vi-nfc.txt'), 'utf8');
  const nfd = readFileSync(join(fixturesDir, 'transcripts/vi-nfd.txt'), 'utf8');

  it('vi-nfc.txt đã ở dạng NFC (không đổi khi chuẩn hoá lại)', () => {
    expect(nfc.normalize('NFC')).toBe(nfc);
  });

  it('vi-nfd.txt đã ở dạng NFD (không đổi khi chuẩn hoá lại)', () => {
    expect(nfd.normalize('NFD')).toBe(nfd);
  });

  it('hai file khác nhau về byte nhưng bằng nhau sau khi chuẩn hoá NFC (QĐ-06)', () => {
    expect(Buffer.byteLength(nfc, 'utf8')).not.toBe(Buffer.byteLength(nfd, 'utf8'));
    expect(nfc.normalize('NFC')).toBe(nfd.normalize('NFC'));
  });

  it('NFD dài hơn NFC vì dấu tách rời (đúng bản chất để test đếm độ dài)', () => {
    expect([...nfd].length).toBeGreaterThan([...nfc].length);
  });
});

describe('fixture kịch bản token', () => {
  for (const name of ['single-speaker', 'speaker-change', 'alternating']) {
    it(`${name}.json đúng cấu trúc batches[][]`, () => {
      const data = JSON.parse(
        readFileSync(join(fixturesDir, `tokens/${name}.json`), 'utf8'),
      ) as { batches: { text: string; is_final: boolean }[][] };
      expect(Array.isArray(data.batches)).toBe(true);
      for (const batch of data.batches) {
        for (const tok of batch) {
          expect(typeof tok.text).toBe('string');
          expect(typeof tok.is_final).toBe('boolean');
        }
      }
    });
  }
});
