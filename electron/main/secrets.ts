// Lưu API key qua kho khoá của hệ điều hành (FR-17). Bọc quanh Electron
// `safeStorage` (Keychain / DPAPI / libsecret) nhưng KHÔNG import electron ở
// đây — backend được tiêm vào qua `EncryptionBackend` để test được ngoài app,
// và để cấm mọi rò rỉ key vào renderer/log/plaintext (NFR-04).
//
// Cạm bẫy v1: dùng electron-store với encryptionKey hardcode — đó là obfuscation,
// không phải mã hoá. Ở đây key thật đi qua kho khoá OS; nếu OS không có kho khoá
// thì BÁO người dùng, KHÔNG âm thầm ghi plaintext (TC-SEC-003).

import { open, readFile, chmod, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

/** Đúng chữ ký các hàm của Electron `safeStorage` mà ta dùng. */
export interface EncryptionBackend {
  isEncryptionAvailable(): boolean;
  encryptString(plaintext: string): Buffer;
  decryptString(ciphertext: Buffer): string;
}

interface SecretsFile {
  encrypted: boolean;
  /** base64 — ciphertext khi encrypted:true, base64(utf8) khi encrypted:false. */
  value: string;
}

export type SetKeyResult = { ok: true; encrypted: true } | { ok: false; reason: 'no_keystore' };
export type SetKeyPlaintextResult = { ok: true; encrypted: false };

export interface SecretsOptions {
  backend: EncryptionBackend;
  filePath: string;
}

export class Secrets {
  private readonly backend: EncryptionBackend;
  private readonly filePath: string;

  constructor(opts: SecretsOptions) {
    this.backend = opts.backend;
    this.filePath = opts.filePath;
  }

  /**
   * Lưu key đã mã hoá qua kho khoá OS. Nếu OS không có kho khoá thì trả
   * {ok:false, reason:'no_keystore'} và KHÔNG ghi gì — caller phải cảnh báo
   * người dùng rồi (nếu người dùng đồng ý) mới gọi setKeyPlaintext.
   */
  async setKey(key: string): Promise<SetKeyResult> {
    if (!this.backend.isEncryptionAvailable()) {
      return { ok: false, reason: 'no_keystore' };
    }
    const cipher = this.backend.encryptString(key);
    await this.writeFile({ encrypted: true, value: cipher.toString('base64') });
    return { ok: true, encrypted: true };
  }

  /**
   * Lưu key KHÔNG mã hoá — chỉ khi người dùng đã được cảnh báo và chấp nhận.
   * Là lựa chọn tường minh, không phải mặc định âm thầm.
   */
  async setKeyPlaintext(key: string): Promise<SetKeyPlaintextResult> {
    await this.writeFile({ encrypted: false, value: Buffer.from(key, 'utf8').toString('base64') });
    return { ok: true, encrypted: false };
  }

  /**
   * Đọc key. Trả null khi: chưa lưu, file hỏng, hoặc giải mã thất bại (kho khoá
   * đổi / ciphertext từ máy khác — TC-SEC-004). Caller dẫn người dùng nhập lại.
   */
  async getKey(): Promise<string | null> {
    let parsed: SecretsFile;
    try {
      parsed = JSON.parse(await readFile(this.filePath, 'utf8')) as SecretsFile;
    } catch {
      return null;
    }
    const raw = Buffer.from(parsed.value, 'base64');
    if (parsed.encrypted) {
      try {
        return this.backend.decryptString(raw);
      } catch {
        return null; // kho khoá đổi → không giải mã được, không crash
      }
    }
    return raw.toString('utf8');
  }

  private async writeFile(data: SecretsFile): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    // Mở với mode 0600 ngay từ đầu; chmod lại phòng khi umask cắt bớt (TC-SEC-007).
    const handle = await open(this.filePath, 'w', 0o600);
    try {
      await handle.writeFile(JSON.stringify(data), 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (process.platform !== 'win32') {
      await chmod(this.filePath, 0o600);
    }
  }
}
