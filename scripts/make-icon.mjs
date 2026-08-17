// Sinh icon ứng dụng 1024×1024 (build-resources/icon.png) — KHÔNG dùng thư viện
// ảnh, tự encode PNG. Hình: microphone trắng trên nền bo góc gradient xanh
// thương hiệu → đọc ngay ra "ghi âm / giọng nói". electron-builder tự chuyển sang
// .icns/.ico/.png cho từng nền tảng.
//
// Khử răng cưa bằng supersampling (SS² mẫu/điểm ảnh, trộn premultiplied để mép
// bo góc không bị viền tối). Không phụ thuộc gì ngoài zlib của Node.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const SIZE = 1024;
const SS = 4; // hệ số supersample (4×4 = 16 mẫu/điểm ảnh)
const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'build-resources');
mkdirSync(outDir, { recursive: true });

// ── Màu (khớp accent trong style.css) ────────────────────────────────────────
const bgTop = [91, 147, 255]; // #5b93ff — sáng ở trên
const bgBot = [56, 119, 240]; // #3877f0 — đậm ở dưới (chiều sâu)
const white = [255, 255, 255];

// ── Hình học microphone (trong hệ toạ độ 1024) ───────────────────────────────
const cx = SIZE / 2;
const capTop = 336; // trục dọc của "đầu mic" (viên nang bo tròn)
const capBot = 520;
const capR = 112;
const cradleCy = 452; // tâm vòng ôm (cradle) hình chữ U
const cradleIn = 150;
const cradleOut = 190;
const stemTop = cradleCy + cradleOut - 6; // thân nối từ đáy cradle xuống đế
const baseY = 712;
const stemHalf = 17;
const baseHalf = 122;
const baseR = 15;

// Nền bo góc (squircle nhẹ).
const pad = 84;
const corner = 224;

function inRoundedRect(x, y) {
  const lo = pad;
  const hi = SIZE - pad;
  if (x < lo || x > hi || y < lo || y > hi) return false;
  const corners = [
    [lo + corner, lo + corner, x < lo + corner && y < lo + corner],
    [hi - corner, lo + corner, x > hi - corner && y < lo + corner],
    [lo + corner, hi - corner, x < lo + corner && y > hi - corner],
    [hi - corner, hi - corner, x > hi - corner && y > hi - corner],
  ];
  for (const [ccx, ccy, active] of corners) {
    if (active && Math.hypot(x - ccx, y - ccy) > corner) return false;
  }
  return true;
}

/** Khoảng cách từ điểm tới đoạn thẳng AB (để vẽ viên nang / thanh bo tròn). */
function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function inMic(x, y) {
  // Đầu mic: viên nang dọc.
  if (distSeg(x, y, cx, capTop, cx, capBot) <= capR) return true;
  // Vòng ôm chữ U: nửa dưới của một vành khuyên.
  const d = Math.hypot(x - cx, y - cradleCy);
  if (y >= cradleCy && d >= cradleIn && d <= cradleOut) return true;
  // Thân dọc.
  if (Math.abs(x - cx) <= stemHalf && y >= stemTop && y <= baseY) return true;
  // Đế: thanh ngang bo tròn.
  if (distSeg(x, y, cx - baseHalf, baseY, cx + baseHalf, baseY) <= baseR) return true;
  return false;
}

/** Màu tại một điểm mẫu → [r,g,b,a] (a: 0 hoặc 255). Ngoài nền bo góc = trong suốt. */
function sampleColor(x, y) {
  if (!inRoundedRect(x, y)) return [0, 0, 0, 0];
  if (inMic(x, y)) return [white[0], white[1], white[2], 255];
  const t = y / SIZE;
  return [
    Math.round(bgTop[0] + (bgBot[0] - bgTop[0]) * t),
    Math.round(bgTop[1] + (bgBot[1] - bgTop[1]) * t),
    Math.round(bgTop[2] + (bgBot[2] - bgTop[2]) * t),
    255,
  ];
}

// ── Render có khử răng cưa (premultiplied averaging) ─────────────────────────
const raw = Buffer.alloc(SIZE * (1 + SIZE * 4));
const N = SS * SS;
let p = 0;
for (let y = 0; y < SIZE; y++) {
  raw[p++] = 0; // filter: none
  for (let x = 0; x < SIZE; x++) {
    let ar = 0;
    let ag = 0;
    let ab = 0;
    let aa = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const [r, g, b, a] = sampleColor(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS);
        const af = a / 255;
        ar += r * af;
        ag += g * af;
        ab += b * af;
        aa += af;
      }
    }
    const outA = aa / N;
    if (outA > 0) {
      raw[p++] = Math.round(ar / N / outA);
      raw[p++] = Math.round(ag / N / outA);
      raw[p++] = Math.round(ab / N / outA);
      raw[p++] = Math.round(outA * 255);
    } else {
      raw[p++] = 0;
      raw[p++] = 0;
      raw[p++] = 0;
      raw[p++] = 0;
    }
  }
}

// ── Encode PNG (không thư viện) ───────────────────────────────────────────────
const CRC = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC[n] = c >>> 0;
}
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = CRC[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // color type RGBA
const png = Buffer.concat([
  sig,
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

writeFileSync(join(outDir, 'icon.png'), png);
console.log(`Đã tạo build-resources/icon.png (${SIZE}×${SIZE}, ${png.length} byte, SS=${SS}).`);
