import { test, expect } from '@playwright/test';
import { FakeSonioxServer } from '../fake-soniox/index.js';
import { launchApp, seedApiKey, closeApp, type AppHandle } from './helpers.js';

// Phase 5 E2E — luồng nghiệp vụ cốt lõi qua UI thật. Fake Soniox trả token theo
// kịch bản; thiết bị audio giả của Chromium làm nguồn mic.

let server: FakeSonioxServer;
let h: AppHandle;

test.afterEach(async () => {
  if (h) await closeApp(h);
  if (server) await server.stop();
});

function scriptServer(): FakeSonioxServer {
  return new FakeSonioxServer({
    scenario: {
      type: 'script',
      emit: 'onAudio',
      batches: [
        [{ text: 'xin chào', is_final: true, speaker: '1', start_ms: 0, end_ms: 800 }],
        [{ text: 'cảm ơn', is_final: true, speaker: '2', start_ms: 800, end_ms: 1600 }],
      ],
      finishOnEnd: true,
    },
  });
}

test('TC-E2E-001: ghi → dừng → transcript ở trang Nhắc lại', async () => {
  server = scriptServer();
  await server.start();
  h = await launchApp(server.url);
  await seedApiKey(h.win);

  await h.win.getByRole('button', { name: 'Bắt đầu' }).click();
  // Chờ ít nhất 1 segment hiện trên trang Ghi âm (token đầu đã về).
  await expect(h.win.locator('.segment').first()).toBeVisible({ timeout: 10_000 });
  await h.win.getByRole('button', { name: 'Dừng' }).click();

  // Sau khi dừng, app chuyển sang trang Nhắc lại của cuộc họp vừa ghi.
  await expect(h.win.locator('.segment')).toHaveCount(2);
  await expect(h.win.locator('.segment').first()).toContainText('xin chào');
});

test('TC-E2E-002: ghi → dừng → cuộc họp xuất hiện ở Lịch sử', async () => {
  server = scriptServer();
  await server.start();
  h = await launchApp(server.url);
  await seedApiKey(h.win);

  await h.win.getByRole('button', { name: 'Bắt đầu' }).click();
  await expect(h.win.locator('.segment').first()).toBeVisible({ timeout: 10_000 });
  await h.win.getByRole('button', { name: 'Dừng' }).click();

  await h.win.locator('.nav-item', { hasText: 'Lịch sử' }).click();
  // Có ít nhất một bản ghi trong Lịch sử.
  await expect(h.win.locator('.segment').first()).toBeVisible();
});
