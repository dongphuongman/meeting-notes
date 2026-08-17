import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Secrets, type EncryptionBackend } from '../../electron/main/secrets.js';

// Phase 1 — Bí mật. Test trước code. Truy vết: TC-SEC-002/003/004/007
// (FR-17, NFR-04, NFR-06). Chạy ngoài Electron nên backend safeStorage được
// tiêm vào (dependency injection) qua interface EncryptionBackend.

// Backend giả: "mã hoá" = đảo byte + tiền tố, đủ để phân biệt với plaintext.
function fakeBackend(available = true): EncryptionBackend {
  const MAGIC = Buffer.from('ENC:');
  return {
    isEncryptionAvailable: () => available,
    encryptString: (s) => Buffer.concat([MAGIC, Buffer.from(s, 'utf8')]),
    decryptString: (b) => {
      if (!b.subarray(0, 4).equals(MAGIC)) throw new Error('ciphertext lạ, không giải mã được');
      return b.subarray(4).toString('utf8');
    },
  };
}

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mn-sec-'));
  file = join(dir, 'secrets.json');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('lưu & đọc key qua kho khoá OS (FR-17)', () => {
  it('setKey rồi getKey trả lại đúng key', async () => {
    const s = new Secrets({ backend: fakeBackend(), filePath: file });
    const r = await s.setKey('sk-abc-123');
    expect(r.ok).toBe(true);
    expect(await s.getKey()).toBe('sk-abc-123');
  });

  it('TC-SEC-002: trên đĩa là base64 ciphertext, encrypted:true — KHÔNG plaintext', async () => {
    const s = new Secrets({ backend: fakeBackend(), filePath: file });
    await s.setKey('sk-secret-xyz');
    const onDisk = JSON.parse(await readFile(file, 'utf8')) as { encrypted: boolean; value: string };
    expect(onDisk.encrypted).toBe(true);
    // Không lộ key thô.
    expect(await readFile(file, 'utf8')).not.toContain('sk-secret-xyz');
    // value là base64 hợp lệ.
    expect(onDisk.value).toMatch(/^[A-Za-z0-9+/]+=*$/);
    // Giải base64 ra đúng ciphertext của backend (có tiền tố ENC:), không phải utf8 thô.
    expect(Buffer.from(onDisk.value, 'base64').toString('utf8')).toBe('ENC:sk-secret-xyz');
  });

  it('getKey khi chưa lưu gì → null', async () => {
    const s = new Secrets({ backend: fakeBackend(), filePath: file });
    expect(await s.getKey()).toBeNull();
  });
});

describe('không có kho khoá OS (TC-SEC-003, NFR-04)', () => {
  it('setKey báo no_keystore và KHÔNG âm thầm ghi file', async () => {
    const s = new Secrets({ backend: fakeBackend(false), filePath: file });
    const r = await s.setKey('sk-abc');
    expect(r).toEqual({ ok: false, reason: 'no_keystore' });
    // Tuyệt đối không ghi plaintext ngầm.
    await expect(stat(file)).rejects.toThrow();
  });

  it('setKeyPlaintext là lựa chọn TƯỜNG MINH: encrypted:false, có cảnh báo ở caller', async () => {
    const s = new Secrets({ backend: fakeBackend(false), filePath: file });
    const r = await s.setKeyPlaintext('sk-abc');
    expect(r).toEqual({ ok: true, encrypted: false });
    const onDisk = JSON.parse(await readFile(file, 'utf8')) as { encrypted: boolean; value: string };
    expect(onDisk.encrypted).toBe(false);
    expect(Buffer.from(onDisk.value, 'base64').toString('utf8')).toBe('sk-abc');
    expect(await s.getKey()).toBe('sk-abc');
  });
});

describe('kho khoá đổi, không giải mã được (TC-SEC-004)', () => {
  it('ciphertext từ máy khác → getKey trả null, không crash', async () => {
    // File encrypted:true nhưng value không phải ciphertext của backend hiện tại.
    await writeFile(
      file,
      JSON.stringify({ encrypted: true, value: Buffer.from('rác từ máy khác').toString('base64') }),
      'utf8',
    );
    const s = new Secrets({ backend: fakeBackend(), filePath: file });
    expect(await s.getKey()).toBeNull();
  });

  it('secrets.json hỏng cú pháp → getKey null', async () => {
    await writeFile(file, '{ hỏng', 'utf8');
    const s = new Secrets({ backend: fakeBackend(), filePath: file });
    expect(await s.getKey()).toBeNull();
  });
});

describe('quyền file (TC-SEC-007, NFR-04)', () => {
  it.skipIf(process.platform === 'win32')('secrets.json là 0600', async () => {
    const s = new Secrets({ backend: fakeBackend(), filePath: file });
    await s.setKey('sk-abc');
    const mode = (await stat(file)).mode & 0o777;
    expect(mode).toBe(0o600);
  });
});
