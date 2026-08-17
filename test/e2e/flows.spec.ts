import { test, expect } from '@playwright/test';
import { FakeSonioxServer } from '../fake-soniox/index.js';
import { launchApp, seedApiKey, closeApp, type AppHandle } from './helpers.js';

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
      // Hai lô, ĐỔI speaker, để lô đầu được flush thành segment ngay lúc đang ghi
      // (nhóm cuối luôn giữ lại; chỉ đổi speaker mới cắt).
      batches: [
        [{ text: 'xin chào', is_final: true, speaker: '1', start_ms: 0, end_ms: 800 }],
        [{ text: 'cảm ơn', is_final: true, speaker: '2', start_ms: 800, end_ms: 1600 }],
      ],
      finishOnEnd: true,
    },
  });
}

test('TC-E2E-006: đổi ngôn ngữ giữa lúc ghi → nhãn đổi, transcript không đổi', async () => {
  server = scriptServer();
  await server.start();
  h = await launchApp(server.url);
  await seedApiKey(h.win);

  await h.win.getByRole('button', { name: 'Bắt đầu' }).click();
  await expect(h.win.locator('.segment').first()).toContainText('xin chào');

  // Đổi sang tiếng Anh: nút Dừng → Stop, nhưng transcript giữ nguyên.
  await h.win.getByRole('button', { name: 'English' }).click();
  await expect(h.win.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(h.win.locator('.segment').first()).toContainText('xin chào');

  await h.win.getByRole('button', { name: 'Stop' }).click();
});

test('TC-E2E-009: bấm Bắt đầu hai lần thật nhanh → chỉ một cuộc họp (bảng 2.4 R5)', async () => {
  server = scriptServer();
  await server.start();
  h = await launchApp(server.url);
  await seedApiKey(h.win);

  const outcomes = await h.win.evaluate(async () => {
    const api = (
      window as unknown as {
        api: { startRecording(m: boolean): Promise<{ ok: boolean; reason?: string }> };
      }
    ).api;
    return Promise.all([api.startRecording(true), api.startRecording(true)]);
  });
  const okCount = outcomes.filter((o) => o.ok).length;
  const busy = outcomes.find((o) => !o.ok);
  expect(okCount).toBe(1); // đúng một phiên được tạo
  expect(busy?.reason).toBe('busy');

  await h.win.evaluate(async () => {
    await (window as unknown as { api: { stopRecording(): Promise<unknown> } }).api.stopRecording();
  });
});

test('TC-E2E-010: dừng khi chưa có segment nào → cuộc họp rỗng bị xoá (QĐ-02)', async () => {
  // "Rỗng thật" nghĩa là KHÔNG có audio nào: nếu có audio (dù mất mạng) thì phải
  // GIỮ để không mất tiếng. Nên ở đây bắt đầu rồi dừng ngay qua API, không đẩy
  // audio — 0 segment và 0 dropped → xoá. Server 'finish' để dừng nhanh.
  server = new FakeSonioxServer({ scenario: { type: 'finish' } });
  await server.start();
  h = await launchApp(server.url);
  await seedApiKey(h.win);

  await h.win.evaluate(async () => {
    const api = (
      window as unknown as {
        api: { startRecording(m: boolean): Promise<unknown>; stopRecording(): Promise<unknown> };
      }
    ).api;
    await api.startRecording(true);
    await api.stopRecording();
  });

  await h.win.locator('.nav-item', { hasText: 'Lịch sử' }).click();
  await expect(h.win.locator('.segment')).toHaveCount(0);
  await expect(h.win.getByText('Chưa có cuộc họp nào')).toBeVisible();
});
