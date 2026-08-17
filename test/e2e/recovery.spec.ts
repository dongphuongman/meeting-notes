import { test, expect } from '@playwright/test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeSonioxServer } from '../fake-soniox/index.js';
import { launchApp, seedApiKey, closeApp, type AppHandle } from './helpers.js';

// Phase 5/6 (FR-16) — khôi phục sau crash. Giết process khi đang ghi, mở lại →
// hỏi khôi phục → transcript còn nguyên (append-only JSONL).

let server: FakeSonioxServer;
let h: AppHandle;

test.afterEach(async () => {
  if (h) await closeApp(h);
  if (server) await server.stop();
});

test('TC-E2E-007: crash khi đang ghi → mở lại hỏi khôi phục → transcript nguyên vẹn', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'mn-e2e-crash-'));
  server = new FakeSonioxServer({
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
  await server.start();

  // Phiên 1: bắt đầu ghi, chờ ít nhất 1 segment đã chốt (đã ghi xuống đĩa).
  const first = await launchApp(server.url, { userData });
  await seedApiKey(first.win);
  await first.win.getByRole('button', { name: 'Bắt đầu' }).click();
  await expect(first.win.locator('.segment').first()).toBeVisible({ timeout: 10_000 });

  // CRASH: giết process, KHÔNG dừng êm → meeting kẹt 'recording', WAV chưa vá.
  first.app.process().kill('SIGKILL');

  // Phiên 2: mở lại cùng userData → hiện dải khôi phục.
  h = await launchApp(server.url, { userData });
  const prompt = h.win.locator('[data-testid="recovery"]');
  await expect(prompt).toBeVisible();

  await prompt.getByRole('button', { name: 'Khôi phục' }).click();
  // Khôi phục → sang trang Nhắc lại, transcript còn nguyên.
  await expect(h.win.locator('.segment', { hasText: 'xin chào' })).toBeVisible();
  // afterEach đóng app rồi xoá userData.
});
