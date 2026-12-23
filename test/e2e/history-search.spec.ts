import { test, expect } from '@playwright/test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp, closeApp, type AppHandle } from './helpers.js';

// FR-15 (lịch sử), FR-18 (song ngữ). Dữ liệu mẫu chỉ nằm trong userData tạm.

let h: AppHandle;
test.afterEach(async () => {
  if (h) await closeApp(h);
});

const TITLES = ['Họp giao ban', 'Đặt lịch', 'Review (Q3)'];

async function seed(): Promise<string> {
  const userData = await mkdtemp(join(tmpdir(), 'mn-e2e-hs-'));
  for (const [i, title] of TITLES.entries()) {
    const id = `m${i + 1}`;
    await mkdir(join(userData, 'meetings', id), { recursive: true });
    await writeFile(
      join(userData, 'meetings', id, 'meeting.json'),
      JSON.stringify({
        id,
        title,
        status: 'done',
        createdAt: 1_700_000_000_000 + i,
        durationMs: 60_000,
        droppedAudioMs: 0,
        speakerNames: {},
      }),
    );
  }
  return userData;
}

async function open(lang?: 'en'): Promise<void> {
  const userData = await seed();
  h = await launchApp('ws://127.0.0.1:1', { userData });
  if (lang === 'en') await h.win.getByRole('button', { name: 'English' }).click();
  await h.win.locator('.nav-item').nth(2).click();
}

const box = (): ReturnType<AppHandle['win']['getByLabel']> => h.win.getByLabel('Tìm theo tiêu đề');

test('TC-E2E-011: gõ không dấu / chữ hoa → lọc ngay, số lượng khớp số dòng (FR-15)', async () => {
  await open();
  await expect(h.win.locator('.segment')).toHaveCount(3);
  await box().fill('hop');
  await expect(h.win.locator('.segment')).toHaveCount(1);
  await expect(h.win.locator('.segment')).toContainText('Họp giao ban');
  await expect(h.win.getByText('1 cuộc họp')).toBeVisible();
  await box().fill('HOP');
  await expect(h.win.locator('.segment')).toContainText('Họp giao ban');
});

test('TC-E2E-012: gõ "dat" ra "Đặt lịch" (FR-15)', async () => {
  await open();
  await box().fill('dat');
  await expect(h.win.locator('.segment')).toHaveCount(1);
  await expect(h.win.locator('.segment')).toContainText('Đặt lịch');
});

test('TC-E2E-013: ô trống hoặc chỉ khoảng trắng → hiện tất cả (FR-15)', async () => {
  await open();
  await box().fill('   ');
  await expect(h.win.locator('.segment')).toHaveCount(3);
  await expect(h.win.getByText('3 cuộc họp')).toBeVisible();
});

test('TC-E2E-014: không khớp → thông báo riêng, không hiện "chưa có" (FR-15)', async () => {
  await open();
  await box().fill('zzz');
  await expect(h.win.locator('.segment')).toHaveCount(0);
  await expect(h.win.getByText('Không có cuộc họp nào khớp')).toBeVisible();
  await expect(h.win.getByText('Chưa có cuộc họp nào')).toHaveCount(0);
  await expect(h.win.getByText('0 cuộc họp')).toBeVisible();
});

test('TC-E2E-015: xoá khi đang lọc → giữ từ khoá, số lượng đúng (FR-15)', async () => {
  await open();
  await box().fill('a'); // khớp "Họp giao ban" và "Đặt lịch"
  const before = await h.win.locator('.segment').count();
  expect(before).toBeGreaterThan(1);
  await h.win.locator('.segment').first().getByRole('button', { name: 'Xoá' }).click();
  await expect(h.win.locator('.segment')).toHaveCount(before - 1);
  await expect(box()).toHaveValue('a');
  await expect(h.win.getByText(`${before - 1} cuộc họp`)).toBeVisible();
});

test('TC-E2E-016: giao diện tiếng Anh có nhãn và thông báo tiếng Anh (FR-18)', async () => {
  await open('en');
  const en = h.win.getByLabel('Search by title');
  await expect(en).toBeVisible();
  await en.fill('zzz');
  await expect(h.win.getByText('No matching meetings')).toBeVisible();
  await expect(h.win.getByText('No meetings yet')).toHaveCount(0);
});

test('TC-E2E-017: đang soạn chữ (IME) chưa chốt vẫn lọc ngay, chữ không mất/nhân đôi (FR-15)', async () => {
  await open();
  await box().click();
  const cdp = await h.win.context().newCDPSession(h.win);
  // Giả lập bộ gõ qua CDP: ô nhận sự kiện input với composing=true.
  await cdp.send('Input.imeSetComposition', { text: 'd', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.imeSetComposition', { text: 'dat', selectionStart: 3, selectionEnd: 3 });
  await expect(h.win.locator('.segment')).toHaveCount(1);
  await expect(h.win.locator('.segment')).toContainText('Đặt lịch');
  await expect(h.win.getByText('1 cuộc họp')).toBeVisible();
  await expect(box()).toHaveValue('dat'); // không mất, không thành "datdat"
  // Đổi chữ đang soạn: danh sách vẽ lại nhưng chữ vẫn nguyên.
  await cdp.send('Input.imeSetComposition', { text: 'hop', selectionStart: 3, selectionEnd: 3 });
  await expect(h.win.locator('.segment')).toHaveCount(1);
  await expect(h.win.locator('.segment')).toContainText('Họp giao ban');
  await expect(box()).toHaveValue('hop');
  // Chốt chữ: "họp" vẫn ra "Họp giao ban".
  await cdp.send('Input.insertText', { text: 'họp' });
  await expect(box()).toHaveValue('họp');
  await expect(h.win.locator('.segment')).toHaveCount(1);
  await expect(h.win.locator('.segment')).toContainText('Họp giao ban');
  await expect(h.win.getByText('1 cuộc họp')).toBeVisible();
});

test('TC-E2E-017b: nút xoá chữ của ô search vẫn hoạt động (FR-15)', async () => {
  await open();
  await box().fill('zzz');
  await expect(h.win.locator('.segment')).toHaveCount(0);
  await box().press('Escape');
  await expect(box()).toHaveValue('');
  await expect(h.win.locator('.segment')).toHaveCount(3);
});
