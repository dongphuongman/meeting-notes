import { test, expect } from '@playwright/test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp, closeApp, type AppHandle } from './helpers.js';

// DON-7 V2: lọc theo nhãn, sắp xếp, thứ tự ghim. Dữ liệu mẫu chỉ nằm trong userData tạm.

let h: AppHandle;
test.afterEach(async () => {
  if (h) await closeApp(h);
});

type Seed = Record<string, unknown> & { id: string; title: string };
const meeting = (id: string, title: string, extra: Record<string, unknown>): Seed => ({
  id,
  title,
  status: 'done',
  droppedAudioMs: 0,
  speakerNames: {},
  ...extra,
});
const at = (n: number, durationMs: number) => ({ createdAt: 1_700_000_000_000 + n, durationMs });

const SEED: Seed[] = [
  meeting('m1', 'Họp giao ban', { ...at(1, 60_000), tags: ['Nội bộ', 'Họp'] }),
  meeting('m2', 'Đặt lịch', { ...at(2, 180_000), tags: ['nội bộ'] }),
  meeting('m3', 'Review (Q3)', { ...at(3, 30_000), tags: ['Khách hàng'] }),
  meeting('m4', 'Kế hoạch', { ...at(0, 1_000), tags: ['Khách hàng'], pinned: true }),
  meeting('m5', 'Biên bản cũ', {}), // kiểu cũ: thiếu createdAt, durationMs, tags, pinned
];
const NEWEST = ['Kế hoạch', 'Review (Q3)', 'Đặt lịch', 'Họp giao ban', 'Biên bản cũ'];

async function open(opts: { lang?: 'en'; seed?: Seed[] } = {}): Promise<void> {
  const userData = await mkdtemp(join(tmpdir(), 'mn-e2e-hf-'));
  for (const m of opts.seed ?? SEED) {
    await mkdir(join(userData, 'meetings', m.id), { recursive: true });
    await writeFile(join(userData, 'meetings', m.id, 'meeting.json'), JSON.stringify(m));
  }
  h = await launchApp('ws://127.0.0.1:1', { userData });
  if (opts.lang === 'en') await h.win.getByRole('button', { name: 'English' }).click();
  await nav(2);
}
const nav = (i: number): Promise<void> => h.win.locator('.nav-item').nth(i).click();

const titles = () => h.win.locator('.meeting-title');
const rows = () => h.win.locator('.segment');
const tagGroup = () => h.win.getByRole('group', { name: /Lọc theo nhãn|Filter by tag/ });
const chip = (name: string) => tagGroup().getByRole('button', { name, exact: true });
const sortBox = () => h.win.getByRole('combobox', { name: /Sắp xếp|Sort by/ });

async function expectList(want: string[]): Promise<void> {
  await expect(titles()).toHaveText(want);
  await expect(rows()).toHaveCount(want.length);
  await expect(h.win.getByText(`${want.length} cuộc họp`, { exact: true })).toBeVisible();
}

test('SRS-02: nhãn gộp, đúng thứ tự; chọn, bấm lại và "Tất cả" để bỏ lọc', async () => {
  await open();
  await expect(tagGroup().getByRole('button')).toHaveText(['Tất cả', 'Họp', 'Khách hàng', 'nội bộ']);
  await expect(chip('Tất cả')).toHaveAttribute('aria-pressed', 'true');
  await chip('nội bộ').click();
  await expect(chip('nội bộ')).toHaveAttribute('aria-pressed', 'true');
  await expectList(['Đặt lịch', 'Họp giao ban']);
  await chip('nội bộ').click();
  await expectList(NEWEST);
  await chip('Họp').click();
  await expectList(['Họp giao ban']);
  await chip('Tất cả').click();
  await expectList(NEWEST);
});

test('SRS-02: nhãn kết hợp từ khoá; không khớp thì báo không khớp', async () => {
  await open();
  await chip('nội bộ').click();
  await h.win.getByLabel('Tìm theo tiêu đề').fill('dat');
  await expectList(['Đặt lịch']);
  await h.win.getByLabel('Tìm theo tiêu đề').fill('review');
  await expectList([]);
  await expect(h.win.getByText('Không có cuộc họp nào khớp')).toBeVisible();
  await expect(h.win.getByText('Chưa có cuộc họp nào')).toHaveCount(0);
  await expect(tagGroup().getByRole('button')).toHaveCount(4); // không thu hẹp theo từ khoá
});

test('SRS-02: xoá cuộc cuối cùng mang nhãn đang chọn thì tự bỏ lọc', async () => {
  await open();
  await chip('Khách hàng').click();
  await expectList(['Kế hoạch', 'Review (Q3)']);
  await rows().first().getByRole('button', { name: 'Xoá' }).click();
  await expectList(['Review (Q3)']);
  await expect(chip('Khách hàng')).toHaveAttribute('aria-pressed', 'true');
  await rows().first().getByRole('button', { name: 'Xoá' }).click();
  await expectList(['Đặt lịch', 'Họp giao ban', 'Biên bản cũ']);
  await expect(chip('Khách hàng')).toHaveCount(0);
  await expect(chip('Tất cả')).toHaveAttribute('aria-pressed', 'true');
});

test('SRS-03 SRS-04: mặc định mới nhất, đổi cách sắp xếp, ghim luôn đứng đầu', async () => {
  await open();
  await expect(sortBox()).toHaveValue('newest');
  await expectList(NEWEST);
  await expect(rows().first()).toContainText('Đã ghim');
  await expect(h.win.getByText('Đã ghim')).toHaveCount(1);
  await sortBox().selectOption('oldest');
  await expectList(['Kế hoạch', 'Biên bản cũ', 'Họp giao ban', 'Đặt lịch', 'Review (Q3)']);
  await sortBox().selectOption('longest');
  await expectList(['Kế hoạch', 'Đặt lịch', 'Họp giao ban', 'Review (Q3)', 'Biên bản cũ']);
});

test('SRS-04: rời trang rồi quay lại thì bộ lọc và sắp xếp về mặc định', async () => {
  await open();
  await sortBox().selectOption('oldest');
  await chip('Khách hàng').click();
  await h.win.getByLabel('Tìm theo tiêu đề').fill('re');
  await nav(3);
  await nav(2);
  await expect(sortBox()).toHaveValue('newest');
  await expect(chip('Tất cả')).toHaveAttribute('aria-pressed', 'true');
  await expectList(NEWEST);
});

test('SRS-NFR-01: cuộc họp kiểu cũ và tags sai kiểu vẫn hiện, không NaN; không có nhãn thì ẩn khu nhãn', async () => {
  await open({
    seed: [meeting('a', 'Biên bản cũ', {}), meeting('b', 'Nhãn hỏng', { tags: 'abc' })],
  });
  await expect(titles()).toHaveText(['Biên bản cũ', 'Nhãn hỏng']);
  await expect(rows().first()).toContainText('0:00');
  await expect(h.win.locator('.main')).not.toContainText('NaN');
  await expect(tagGroup()).toHaveCount(0);
});

test('SRS-02: nhãn 30 ký tự và 10 nhãn không làm vỡ bố cục ở cửa sổ hẹp', async () => {
  const tags = ['x'.repeat(30), ...Array.from({ length: 9 }, (_, i) => `Nhãn số ${i}`)];
  await open({ seed: [meeting('a', 'T'.repeat(120), { ...at(1, 1000), tags, pinned: true })] });
  await h.app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    w.setMinimumSize(0, 0);
    w.setContentSize(480, 700);
  });
  await expect.poll(() => h.win.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(480);
  await expect(rows().getByRole('listitem')).toHaveCount(10);
  const overflow = await h.win.locator('.main').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const remove = rows().getByRole('button', { name: 'Xoá' });
  await remove.scrollIntoViewIfNeeded();
  await expect(remove).toBeInViewport({ ratio: 1 });
});

test('SRS-NFR-04: lọc và sắp xếp chỉ bằng bàn phím, giao diện tiếng Anh', async () => {
  await open({ lang: 'en' });
  const press = (k: string): Promise<void> => h.win.keyboard.press(k);
  await h.win.getByLabel('Search by title').focus();
  await press('Tab');
  await expect(sortBox()).toBeFocused();
  await press('o'); // gõ chữ đầu trên <select> đang đóng: "Oldest first"
  await expect(sortBox()).toHaveValue('oldest');
  await expect(titles().nth(1)).toHaveText('Biên bản cũ');

  await press('Tab');
  await expect(chip('All')).toBeFocused();
  await expect(chip('All')).toHaveCSS('outline-style', 'solid');
  await press('ArrowRight');
  await expect(chip('Họp')).toBeFocused();
  await press('ArrowDown');
  await expect(chip('Khách hàng')).toBeFocused();
  await press('Enter');
  await expect(chip('Khách hàng')).toHaveAttribute('aria-pressed', 'true');
  await expect(titles()).toHaveText(['Kế hoạch', 'Review (Q3)']);
  await press('Space');
  await expect(chip('Khách hàng')).toHaveAttribute('aria-pressed', 'false');
  await expect(rows()).toHaveCount(5);
  await press('ArrowLeft');
  await expect(chip('Họp')).toBeFocused();
  await press('Space');
  await expect(titles()).toHaveText(['Họp giao ban']);
  await press('Shift+Tab');
  await expect(chip('All')).toBeFocused();
  await press('Enter');
  await expect(rows()).toHaveCount(5);
  await expect(h.win.getByText('Pinned', { exact: true })).toBeVisible();
});

test('SRS-NFR-01: không đọc được danh sách thì báo lỗi, không báo "chưa có cuộc họp"', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'mn-e2e-hf-'));
  await writeFile(join(userData, 'meetings'), 'không phải thư mục');
  h = await launchApp('ws://127.0.0.1:1', { userData });
  await nav(2);
  await expect(h.win.getByRole('alert')).toContainText('Không đọc được danh sách cuộc họp');
  await expect(h.win.getByText('Chưa có cuộc họp nào')).toHaveCount(0);
});
