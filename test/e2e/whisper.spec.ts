import { test, expect } from '@playwright/test';
import { launchApp, closeApp, type AppHandle } from './helpers.js';

// E2E provider Whisper (local, batch). Transcriber giả tiêm qua env (WHISPER_FAKE)
// như SUMMARY_FAKE — không cần server Whisper, không cần mạng, không cần API key.
// Whisper là BATCH: segment chỉ hiện khi flush (lúc Dừng), không có token realtime.

let h: AppHandle;

test.afterEach(async () => {
  if (h) await closeApp(h);
});

/** Đặt provider ASR = whisper trong Cài đặt (đọc lại lúc bắt đầu ghi). */
async function selectWhisper(win: AppHandle['win']): Promise<void> {
  await win.evaluate(async () => {
    const api = (
      window as unknown as {
        api: { setASRConfig(cfg: { provider: string; endpoint: string; model: string }): Promise<unknown> };
      }
    ).api;
    await api.setASRConfig({ provider: 'whisper', endpoint: '', model: '' });
  });
}

test('TC-E2E-WHISPER: ghi → dừng dùng Whisper local (không cần key) → transcript', async () => {
  // Soniox URL không dùng tới (provider=whisper) — truyền giá trị giả.
  h = await launchApp('ws://127.0.0.1:1/unused', {
    env: { WHISPER_FAKE: '1', WHISPER_FAKE_TEXT: 'văn bản Whisper giả' },
  });
  await selectWhisper(h.win);

  // KHÔNG seed API key: Whisper local không cần key. Bắt đầu vẫn phải chạy được.
  await h.win.getByRole('button', { name: 'Bắt đầu' }).click();
  // Batch: chưa có segment lúc đang ghi. Ghi một chút để buffer có audio.
  await h.win.waitForTimeout(1500);
  await h.win.getByRole('button', { name: 'Dừng' }).click();

  // Dừng flush cửa sổ cuối → transcriber giả trả text → 1 segment ở trang Nhắc lại.
  await expect(h.win.locator('.segment').first()).toBeVisible({ timeout: 10_000 });
  await expect(h.win.locator('.segment').first()).toContainText('văn bản Whisper giả');
});
