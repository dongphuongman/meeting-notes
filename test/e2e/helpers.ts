import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Hạ tầng E2E: launch app đã build, trỏ Soniox sang fake server (qua env), dùng
// userData tạm, và bật thiết bị audio giả của Chromium (thay mic — "audio file
// thay mic" theo mục 3.2). Không đụng dữ liệu thật, không cần mạng.

export interface AppHandle {
  app: ElectronApplication;
  win: Page;
  userData: string;
}

export interface LaunchOptions {
  /** Dùng lại userData có sẵn (test khôi phục / khởi động lại). Mặc định tạo mới. */
  userData?: string;
  /** Env bổ sung (ví dụ SUMMARY_FAKE cho tóm tắt giả). */
  env?: Record<string, string>;
}

export async function launchApp(sonioxUrl: string, opts: LaunchOptions = {}): Promise<AppHandle> {
  const userData = opts.userData ?? (await mkdtemp(join(tmpdir(), 'mn-e2e-')));
  const app = await electron.launch({
    args: [
      'dist/electron/main/index.js',
      '--use-fake-ui-for-media-stream', // tự cấp quyền mic
      '--use-fake-device-for-media-stream', // thiết bị audio giả (thay mic)
    ],
    env: { ...process.env, SONIOX_URL: sonioxUrl, MN_USER_DATA: userData, ...opts.env },
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.brand');
  return { app, win, userData };
}

/** Nạp sẵn API key (dạng plaintext để không phụ thuộc kho khoá OS trong test). */
export async function seedApiKey(win: Page, key = 'fake-key'): Promise<void> {
  await win.evaluate(async (k) => {
    const api = (
      window as unknown as {
        api: {
          setApiKeyPlaintext(x: string): Promise<unknown>;
          setSummaryApiKeyPlaintext(x: string): Promise<unknown>;
        };
      }
    ).api;
    await api.setApiKeyPlaintext(k);
    await api.setSummaryApiKeyPlaintext(k); // key tóm tắt (LLM giả không dùng tới nhưng cần "có key")
  }, key);
}

/** Đóng app; xoá userData trừ khi keepData (để test khởi động lại). */
export async function closeApp(h: AppHandle, keepData = false): Promise<void> {
  await h.app.close();
  if (!keepData) await rm(h.userData, { recursive: true, force: true });
}
