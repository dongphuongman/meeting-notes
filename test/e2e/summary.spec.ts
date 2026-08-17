import { test, expect } from '@playwright/test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeSonioxServer } from '../fake-soniox/index.js';
import { launchApp, seedApiKey, closeApp, type AppHandle } from './helpers.js';

// Phase 6 E2E — các luồng phụ thuộc summarizer/rename (đã hoãn từ Phase 5).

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

async function recordOne(): Promise<void> {
  await h.win.getByRole('button', { name: 'Bắt đầu' }).click();
  await expect(h.win.locator('.segment').first()).toBeVisible({ timeout: 10_000 });
  await h.win.getByRole('button', { name: 'Dừng' }).click();
  // Sau dừng → trang Nhắc lại của cuộc họp vừa ghi.
  await expect(h.win.locator('.segment')).toHaveCount(2);
}

test('TC-E2E-003: sinh tóm tắt (LLM giả) → hiển thị, status → done', async () => {
  server = scriptServer();
  await server.start();
  h = await launchApp(server.url, { env: { SUMMARY_FAKE: '1', SUMMARY_FAKE_TEXT: 'TÓM TẮT GIẢ.' } });
  await seedApiKey(h.win);
  await recordOne();

  await h.win.getByRole('button', { name: 'Tạo tóm tắt' }).click();
  await expect(h.win.locator('[data-testid="summary"]')).toContainText('TÓM TẮT GIẢ.');

  // status đi tới done (nhãn ở Lịch sử).
  await h.win.locator('.nav-item', { hasText: 'Lịch sử' }).click();
  await expect(h.win.getByText('Xong', { exact: false }).first()).toBeVisible();
});

test('TC-E2E-008: sao chép Markdown → clipboard chứa tiêu đề + transcript', async () => {
  server = scriptServer();
  await server.start();
  h = await launchApp(server.url);
  await seedApiKey(h.win);
  await recordOne();

  await h.win.getByRole('button', { name: 'Sao chép Markdown' }).click();
  const clip = await h.app.evaluate(({ clipboard }) => clipboard.readText());
  expect(clip).toContain('# Cuộc họp mới');
  expect(clip).toContain('xin chào');
  expect(clip).toContain('Người nói 1');
});

test('TC-E2E-005: đổi tên người nói → áp cho segment, còn sau khi khởi động lại', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'mn-e2e-ren-'));
  server = scriptServer();
  await server.start();
  h = await launchApp(server.url, { userData });
  await seedApiKey(h.win);
  await recordOne();

  // Đổi tên người nói "1" → "Anh Tuấn".
  const row = h.win.locator('.row', { hasText: 'Người nói 1' }).first();
  await row.locator('input').fill('Anh Tuấn');
  await row.getByRole('button', { name: 'Đổi tên' }).click();
  await expect(h.win.locator('.segment', { hasText: 'xin chào' }).locator('.who')).toContainText('Anh Tuấn');

  // Khởi động lại app (cùng userData) → tên vẫn còn.
  await closeApp(h, true); // giữ userData
  h = await launchApp(server.url, { userData });
  await h.win.locator('.nav-item', { hasText: 'Lịch sử' }).click();
  // Nút "Nhắc lại" trong HÀNG lịch sử (không phải nav-item ở sidebar).
  await h.win.locator('.main .segment').first().getByRole('button', { name: 'Nhắc lại' }).click();
  await expect(h.win.locator('.segment', { hasText: 'xin chào' }).locator('.who')).toContainText('Anh Tuấn');
  // afterEach đóng app rồi xoá userData.
});
