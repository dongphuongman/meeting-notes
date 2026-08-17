// Sinh fixture nhị phân / phụ thuộc mã hoá: file WAV 16 kHz và transcript tiếng
// Việt ở hai dạng chuẩn hoá NFC và NFD. Chạy: `npm run fixtures:build`.
//
// Tự chứa (không import .ts) để chạy bằng `node` trần, không cần bước biên dịch.
// Bộ token JSON để tĩnh, tay-viết trong test/fixtures/tokens/ vì cần đọc được.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const audioDir = join(root, 'test/fixtures/audio');
const transDir = join(root, 'test/fixtures/transcripts');
mkdirSync(audioDir, { recursive: true });
mkdirSync(transDir, { recursive: true });

const SAMPLE_RATE = 16000;

function makeWav(samples) {
  const numChannels = 1;
  const bits = 16;
  const byteRate = (SAMPLE_RATE * numChannels * bits) / 8;
  const blockAlign = (numChannels * bits) / 8;
  const dataSize = samples.length * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bits, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(samples[i], 44 + i * 2);
  return buf;
}

function sine(seconds, freq) {
  const n = Math.round(seconds * SAMPLE_RATE);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = Math.round(Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE) * 0.6 * 32767);
  }
  return out;
}

// 0,5 s sine 440 Hz — audio nghe được, đúng 16 kHz mono s16le.
writeFileSync(join(audioDir, 'sample-16k.wav'), makeWav(sine(0.5, 440)));
// 0,2 s khoảng lặng — số byte chẵn, tiện test đếm byte (FR-03).
writeFileSync(join(audioDir, 'silence-16k.wav'), makeWav(new Int16Array(Math.round(0.2 * SAMPLE_RATE))));

// Transcript tiếng Việt có dấu, hai dạng chuẩn hoá.
const base =
  'Cuộc họp về kế hoạch triển khai quý bốn.\n' +
  'Người trình bày: Nguyễn Thị Hoà.\n' +
  'Chủ đề: đồng bộ hoá dữ liệu và bảo mật khoá API.';
const nfc = base.normalize('NFC');
const nfd = base.normalize('NFD');
writeFileSync(join(transDir, 'vi-nfc.txt'), nfc, 'utf8');
writeFileSync(join(transDir, 'vi-nfd.txt'), nfd, 'utf8');
writeFileSync(
  join(transDir, 'normalization.json'),
  JSON.stringify(
    {
      note: 'Cùng nội dung, hai dạng chuẩn hoá khác nhau. NFC dựng sẵn, NFD tách dấu.',
      nfcCodepointLength: [...nfc].length,
      nfdCodepointLength: [...nfd].length,
      nfcByteLength: Buffer.byteLength(nfc, 'utf8'),
      nfdByteLength: Buffer.byteLength(nfd, 'utf8'),
      equalAfterNFC: nfc.normalize('NFC') === nfd.normalize('NFC'),
    },
    null,
    2,
  ) + '\n',
  'utf8',
);

console.log('Fixtures đã tạo: WAV 16 kHz + transcript NFC/NFD.');
