import { test, expect } from '@playwright/test';
import { FakeSonioxServer, type Scenario } from '../fake-soniox/index.js';
import { launchApp, seedApiKey, closeApp, type AppHandle } from './helpers.js';

// Nhóm A — các chức năng bổ sung: FR-30 (xác nhận chi phí), FR-19 (đổi tên cuộc
// họp), TC-Q1-009 (hiển thị phần audio mất). FR-02/FR-10 phủ ở tầng unit.

let server: FakeSonioxServer;
let h: AppHandle;

test.afterEach(async () => {
  if (h) await closeApp(h);
  if (server) await server.stop();
});

function scriptServer(batches: { text: string; is_final: boolean; speaker: string }[][]): Scenario {
  return { type: 'script', emit: 'onAudio', batches, finishOnEnd: true };
}
const twoSpeakers = [
  [{ text: 'xin chào mọi người', is_final: true, speaker: '1' }],
  [{ text: 'cảm ơn rất nhiều', is_final: true, speaker: '2' }],
];

async function recordAndStop(minSegments = 2): Promise<void> {
  await h.win.getByRole('button', { name: 'Bắt đầu' }).click();
  await expect(h.win.locator('.segment').first()).toBeVisible({ timeout: 10_000 });
  await h.win.waitForTimeout(600);
  await h.win.getByRole('button', { name: 'Dừng' }).click();
  await expect(h.win.locator('.segment')).toHaveCount(minSegments, { timeout: 5_000 });
}

test('FR-19: đổi tên cuộc họp → hiện ở Lịch sử', async () => {
  server = new FakeSonioxServer({ scenario: scriptServer(twoSpeakers) });
  await server.start();
  h = await launchApp(server.url);
  await seedApiKey(h.win);
  await recordAndStop();

  await h.win.locator('[data-testid="title"]').fill('Họp kế hoạch quý 4');
  await h.win.locator('[data-testid="rename-title"]').click();
  await expect(h.win.locator('[data-testid="title"]')).toHaveValue('Họp kế hoạch quý 4');

  await h.win.locator('.nav-item', { hasText: 'Lịch sử' }).click();
  await expect(h.win.locator('.main').getByText('Họp kế hoạch quý 4')).toBeVisible();
});

test('FR-30: > 3 khối → HỎI xác nhận trước khi gọi API', async () => {
  // 5 đoạn luân phiên → với context window nhỏ, 5 khối → cần xác nhận (6 lượt).
  const five = [
    [{ text: 'đoạn một khá dài', is_final: true, speaker: '1' }],
    [{ text: 'đoạn hai khá dài', is_final: true, speaker: '2' }],
    [{ text: 'đoạn ba khá dài', is_final: true, speaker: '1' }],
    [{ text: 'đoạn bốn khá dài', is_final: true, speaker: '2' }],
    [{ text: 'đoạn năm khá dài', is_final: true, speaker: '1' }],
  ];
  server = new FakeSonioxServer({ scenario: scriptServer(five) });
  await server.start();
  h = await launchApp(server.url, {
    env: { SUMMARY_FAKE: '1', SUMMARY_FAKE_TEXT: 'TÓM TẮT.', SUMMARY_CONTEXT_WINDOW: '2' },
  });
  await seedApiKey(h.win);
  await recordAndStop(5);

  // Bấm Tạo tóm tắt → hiện dải xác nhận (chưa gọi API).
  await h.win.getByRole('button', { name: 'Tạo tóm tắt' }).click();
  const confirm = h.win.locator('[data-testid="confirm"]');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('6 lượt gọi API');

  // Xác nhận → mới thực sự tóm tắt.
  await confirm.getByRole('button', { name: 'Lưu' }).click();
  await expect(h.win.locator('[data-testid="summary"]')).toContainText('TÓM TẮT.');
});

test('TC-Q1-009: cuộc họp có phần audio mất → trang chi tiết báo rõ', async () => {
  // ASR chết (đóng đột ngột) → audio bị đếm droppedAudioMs, cuộc họp được giữ.
  server = new FakeSonioxServer({ scenario: { type: 'sequence', scenarios: [], fallback: { type: 'abrupt_close' } } });
  await server.start();
  h = await launchApp(server.url);
  await seedApiKey(h.win);

  await h.win.getByRole('button', { name: 'Bắt đầu' }).click();
  await h.win.waitForTimeout(900); // audio chạy trong lúc ASR chết → dropped > 0
  await h.win.getByRole('button', { name: 'Dừng' }).click();

  // Có dropped nên giữ → tự sang trang Nhắc lại, hiện dải "… không có transcript".
  const dropped = h.win.locator('[data-testid="dropped"]');
  await expect(dropped).toBeVisible({ timeout: 5_000 });
  await expect(dropped).toContainText('không có transcript');
});
