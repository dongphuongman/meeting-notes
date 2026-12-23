import { test, expect } from '@playwright/test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp, closeApp, type AppHandle } from './helpers.js';
import type { Api } from '../../electron/main/preload.js';

// DON-7 V3: thêm/gỡ nhãn ở trang Nhắc lại, nút ghim ở Lịch sử.
// Dữ liệu mẫu chỉ nằm trong userData tạm.

let h: AppHandle | undefined;
let llm: Server | undefined;
test.afterEach(async () => {
  if (h) await closeApp(h);
  h = undefined;
  llm?.close();
  llm = undefined;
});

type Seed = Record<string, unknown> & { id: string; title: string };
const meeting = (id: string, title: string, n: number, extra: Record<string, unknown> = {}): Seed => ({
  id,
  title,
  status: 'done',
  createdAt: 1_700_000_000_000 + n,
  durationMs: 60_000,
  droppedAudioMs: 0,
  speakerNames: {},
  ...extra,
});

async function seed(list: Seed[]): Promise<string> {
  const userData = await mkdtemp(join(tmpdir(), 'mn-e2e-tp-'));
  for (const m of list) {
    const dir = join(userData, 'meetings', m.id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'meeting.json'), JSON.stringify(m));
    const segment = { speakerId: '1', text: 'xin chào', startMs: 0, endMs: 800 };
    await writeFile(join(dir, 'segments.jsonl'), JSON.stringify(segment) + '\n');
  }
  return userData;
}

const app = (): AppHandle => h!;
const win = () => app().win;
const nav = (i: number): Promise<void> => win().locator('.nav-item').nth(i).click();

async function launch(userData: string, lang?: 'en'): Promise<void> {
  h = await launchApp('ws://127.0.0.1:1', { userData });
  if (lang === 'en') await win().getByRole('button', { name: 'English' }).click();
  await nav(2);
}
async function open(list: Seed[], lang?: 'en'): Promise<void> {
  await launch(await seed(list), lang);
}
async function restart(): Promise<void> {
  const { userData } = app();
  await closeApp(app(), true);
  h = undefined;
  await launch(userData);
}

const rows = () => win().locator('.meeting-row');
const titles = () => win().locator('.meeting-title');
const review = (title: string): Promise<void> =>
  rows().filter({ hasText: title }).getByRole('button', { name: /^(Nhắc lại|Review)$/ }).click();

const tagInput = () => win().getByRole('textbox', { name: /^(Nhãn mới|New tag)$/ });
const addButton = () => win().getByRole('button', { name: /^(Thêm nhãn|Add tag)$/ });
const tagItems = () => win().getByRole('list', { name: /^(Nhãn|Tags)$/ }).getByRole('listitem');
const removeButton = (tag: string) => win().getByRole('button', { name: `Gỡ nhãn ${tag}`, exact: true });
const tagError = () => win().getByTestId('tag-error');
const tagTexts = () => tagItems().locator('.tag-text');
const pinButton = (title: string) => win().getByRole('button', { name: `Ghim ${title}`, exact: true });
const unpinButton = (title: string) => win().getByRole('button', { name: `Bỏ ghim ${title}`, exact: true });

async function addTag(tag: string): Promise<void> {
  await tagInput().fill(tag);
  await tagInput().press('Enter');
}

const json = async (id: string): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(join(app().userData, 'meetings', id, 'meeting.json'), 'utf8')) as Record<
    string,
    unknown
  >;

test('SRS-01: thêm bằng nút và Enter, gỡ, trùng không tạo thêm; mở lại app vẫn còn', async () => {
  await open([meeting('a', 'Họp A', 1)]);
  await review('Họp A');
  await expect(win().getByText('Chưa có nhãn')).toBeVisible();

  await tagInput().fill('Nội bộ');
  await addButton().click();
  await expect(tagTexts()).toHaveText(['Nội bộ']);
  await expect(tagInput()).toHaveValue('');
  await expect(tagInput()).toBeFocused();

  await addTag('Khách hàng');
  await expect(tagTexts()).toHaveText(['Nội bộ', 'Khách hàng']);
  await expect(tagInput()).toBeFocused();

  await addTag('nội BỘ');
  await expect(tagInput()).toHaveValue('');
  await expect(tagTexts()).toHaveText(['Nội bộ', 'Khách hàng']);
  await expect(tagError()).toHaveCount(0);

  await removeButton('Nội bộ').click();
  await expect(tagTexts()).toHaveText(['Khách hàng']);

  await restart();
  await expect(rows()).toContainText('Khách hàng');
  await review('Họp A');
  await expect(tagTexts()).toHaveText(['Khách hàng']);
});

test('SRS-01: rỗng, quá dài, quá 10 nhãn — giữ chữ đã gõ, lỗi mất khi thành công', async () => {
  const tags = Array.from({ length: 10 }, (_, i) => `n${i}`);
  await open([meeting('a', 'Họp A', 1, { tags })]);
  await review('Họp A');

  await addButton().click();
  await expect(tagError()).toContainText('đang để trống');
  await addTag('   ');
  await expect(tagError()).toContainText('đang để trống');
  await expect(tagInput()).toHaveValue('   ');

  const long = 'x'.repeat(31);
  await addTag(long);
  await expect(tagError()).toContainText('31 ký tự');
  await expect(tagError()).toContainText('tối đa 30');
  await expect(tagInput()).toHaveValue(long);
  await expect(tagInput()).not.toHaveAttribute('maxlength', /.*/);
  await expect(tagInput()).toHaveAttribute('aria-invalid', 'true');

  await addTag('thứ mười một');
  await expect(tagError()).toContainText('tối đa 10 nhãn');
  await expect(tagInput()).toHaveValue('thứ mười một');
  await expect(tagItems()).toHaveCount(10);

  // Đổi ngôn ngữ thì thông báo đang hiện cũng đổi theo.
  await win().getByRole('button', { name: 'English' }).click();
  await expect(tagError()).toContainText('at most 10 tags');
  await expect(tagInput()).toHaveValue('thứ mười một');

  await win().getByRole('button', { name: 'Remove tag n0', exact: true }).click();
  await expect(tagError()).toHaveCount(0);
  await expect(tagInput()).toHaveValue('thứ mười một');
});

test('SRS-01: không tìm thấy, đầu vào không hợp lệ, lỗi ghi — mỗi mã một thông báo', async () => {
  await open([meeting('a', 'Họp A', 1)]);
  await review('Họp A');
  await expect(tagInput()).toBeVisible();

  await rm(join(app().userData, 'meetings', 'a'), { recursive: true, force: true });
  await addTag('mới');
  await expect(tagError()).toContainText('Không tìm thấy cuộc họp');
  await expect(tagInput()).toHaveValue('mới');

  await app().app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('meeting:addTag');
    ipcMain.handle('meeting:addTag', () => ({ ok: false, reason: 'invalid_input' }));
  });
  await addTag('mới');
  await expect(tagError()).toContainText('Nhãn không hợp lệ');

  await app().app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('meeting:addTag');
    ipcMain.handle('meeting:addTag', () => {
      throw new Error('đĩa đầy');
    });
  });
  await addTag('mới');
  await expect(tagError()).toContainText('Không lưu được nhãn');
  await expect(tagInput()).toHaveValue('mới');
});

test('SRS-01: Enter đang soạn chữ không thêm; Enter sau khi chốt thì thêm; bấm nút lấy đúng chữ', async () => {
  await open([meeting('a', 'Họp A', 1)]);
  await review('Họp A');
  await tagInput().click();
  const cdp = await win().context().newCDPSession(win());
  await cdp.send('Input.imeSetComposition', { text: 'hop', selectionStart: 3, selectionEnd: 3 });
  await tagInput().dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await tagInput().dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  // Chờ một vòng IPC để chắc không có lệnh thêm nào đang bay.
  await win().evaluate(() => (window as unknown as { api: Api }).api.listMeetings());
  expect((await json('a'))['tags']).toBeUndefined();
  await expect(tagInput()).toHaveValue('hop');

  await cdp.send('Input.insertText', { text: 'họp' });
  await tagInput().press('Enter');
  await expect(tagTexts()).toHaveText(['họp']);

  await cdp.send('Input.imeSetComposition', { text: 'dat', selectionStart: 3, selectionEnd: 3 });
  await addButton().click();
  await expect(tagTexts()).toHaveText(['họp', 'dat']);
  await expect(tagInput()).toHaveValue('');
});

test('SRS-01: thêm và gỡ nhãn không làm mất tên cuộc họp và tên người nói đang gõ dở', async () => {
  await open([meeting('a', 'Họp A', 1)]);
  await review('Họp A');
  const title = win().getByTestId('title');
  const speaker = win().getByPlaceholder('Đổi tên');
  await title.fill('Tên đang gõ dở');
  await speaker.fill('Anh Tu');
  await addTag('một');
  await expect(tagTexts()).toHaveText(['một']);
  await removeButton('một').click();
  await expect(tagItems()).toHaveCount(0);
  await expect(title).toHaveValue('Tên đang gõ dở');
  await expect(speaker).toHaveValue('Anh Tu');
});

test('SRS-01: kết quả về muộn không đè lên cuộc họp khác đang mở', async () => {
  await open([meeting('a', 'Họp A', 1), meeting('b', 'Họp B', 2, { status: 'recording' })]);
  await review('Họp A');
  await expect(tagInput()).toBeVisible();
  await app().app.evaluate(({ ipcMain }, m) => {
    ipcMain.removeHandler('meeting:addTag');
    ipcMain.handle('meeting:addTag', async () => {
      await new Promise((r) => setTimeout(r, 800));
      return { ok: true, meeting: { ...m, tags: ['của A'] } };
    });
  }, meeting('a', 'Họp A', 1));
  await addTag('của A');
  await win().getByTestId('recovery').getByRole('button', { name: 'Khôi phục' }).click();
  await expect(win().getByTestId('title')).toHaveValue('Họp B');
  await win().waitForTimeout(1200);
  await expect(win().getByTestId('title')).toHaveValue('Họp B');
  await expect(tagItems()).toHaveCount(0);
  await expect(tagInput()).toHaveValue('');
});

test('SRS-01: gắn nhãn khi đang tóm tắt, xong thì còn cả nhãn lẫn tóm tắt', async () => {
  let release = (): void => {};
  llm = createServer((_req, res) => {
    release = () => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: 'TÓM TẮT CHẬM.' } }] }));
    };
  });
  await new Promise<void>((r) => llm!.listen(0, '127.0.0.1', r));
  const { port } = llm.address() as { port: number };
  await open([meeting('a', 'Họp A', 1, { status: 'stopped' })]);
  await win().evaluate(
    (endpoint) => (window as unknown as { api: Api }).api.setLLMConfig({ endpoint, model: 'm' }),
    `http://127.0.0.1:${port}/v1/chat/completions`,
  );
  await review('Họp A');
  await win().getByRole('button', { name: 'Tạo tóm tắt' }).click();
  await expect(win().getByText('Đang tạo tóm tắt…')).toBeVisible();
  await addTag('giữa chừng');
  await expect(tagTexts()).toHaveText(['giữa chừng']);
  release();
  await expect(win().getByTestId('summary')).toContainText('TÓM TẮT CHẬM.');
  await expect(tagTexts()).toHaveText(['giữa chừng']);
  expect(await json('a')).toMatchObject({ tags: ['giữa chừng'], summary: 'TÓM TẮT CHẬM.' });
});

test('SRS-01 SRS-NFR-04: gỡ bằng bàn phím, focus sang nhãn kế tiếp rồi về ô nhập', async () => {
  await open([meeting('a', 'Họp A', 1, { tags: ['một', 'hai', 'ba'] })]);
  await review('Họp A');
  await removeButton('hai').focus();
  await win().keyboard.press('Enter');
  await expect(removeButton('ba')).toBeFocused();
  await win().keyboard.press('Space');
  await expect(tagInput()).toBeFocused(); // gỡ nhãn cuối danh sách
  await removeButton('một').focus();
  await win().keyboard.press('Enter');
  await expect(tagInput()).toBeFocused();
});

test('SRS-NFR-01: 10 nhãn 30 ký tự không làm vỡ trang Nhắc lại ở cửa sổ hẹp', async () => {
  const tags = Array.from({ length: 10 }, (_, i) => `${i}`.padEnd(30, 'x'));
  await open([meeting('a', 'Họp A', 1, { tags })]);
  await review('Họp A');
  await app().app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    w.setMinimumSize(0, 0);
    w.setContentSize(480, 700);
  });
  await expect.poll(() => win().evaluate(() => window.innerWidth)).toBeLessThanOrEqual(480);
  await expect(tagItems()).toHaveCount(10);
  const overflow = await win().locator('.main').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const last = removeButton(tags[9]!);
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
});

test('SRS-03: ghim và bỏ ghim, danh sách sắp lại ngay; mở lại app vẫn còn', async () => {
  await open([meeting('a', 'Cũ', 1), meeting('b', 'Mới', 2)]);
  await expect(titles()).toHaveText(['Mới', 'Cũ']);
  await pinButton('Cũ').click();
  await expect(titles()).toHaveText(['Cũ', 'Mới']);
  await expect(unpinButton('Cũ')).toHaveText('Bỏ ghim');
  await expect(unpinButton('Cũ')).toBeFocused();
  await expect(unpinButton('Cũ')).not.toHaveAttribute('aria-pressed', /.*/);

  await restart();
  await expect(titles()).toHaveText(['Cũ', 'Mới']);
  await unpinButton('Cũ').click();
  await expect(titles()).toHaveText(['Mới', 'Cũ']);
  await expect(pinButton('Cũ')).toBeFocused();

  await restart();
  await expect(titles()).toHaveText(['Mới', 'Cũ']);
  await expect(pinButton('Cũ')).toBeVisible();
});

test('SRS-03: ghim khi đang lọc giữ từ khoá, nhãn, sắp xếp; focus theo dòng và nằm trong khung nhìn', async () => {
  const list = Array.from({ length: 20 }, (_, i) =>
    meeting(`m${i}`, `Họp số ${String(i).padStart(2, '0')}`, i, { tags: ['chung'] }),
  );
  await open([...list, meeting('z', 'Khác', 99)]);
  const search = win().getByLabel('Tìm theo tiêu đề');
  const sort = win().getByRole('combobox', { name: 'Sắp xếp' });
  const chip = win().getByRole('group', { name: 'Lọc theo nhãn' }).getByRole('button', { name: 'chung' });
  await search.fill('hop');
  await chip.click();
  await sort.selectOption('oldest');

  const last = 'Họp số 19';
  await pinButton(last).click();
  await expect(titles().first()).toHaveText(last);
  await expect(unpinButton(last)).toBeFocused();
  await expect(unpinButton(last)).toBeInViewport({ ratio: 1 });
  await expect(search).toHaveValue('hop');
  await expect(sort).toHaveValue('oldest');
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(rows()).toHaveCount(20);

  await win().keyboard.press('Enter');
  await expect(titles().last()).toHaveText(last);
  await expect(pinButton(last)).toBeFocused();
  await expect(pinButton(last)).toBeInViewport({ ratio: 1 });
});

test('SRS-03: ghim cuộc đã bị xoá thì báo lỗi và danh sách theo dữ liệu thật', async () => {
  await open([meeting('a', 'Còn', 1), meeting('b', 'Mất', 2)]);
  await expect(rows()).toHaveCount(2);
  await rm(join(app().userData, 'meetings', 'b'), { recursive: true, force: true });
  await pinButton('Mất').click();
  await expect(win().getByRole('alert')).toContainText('không còn tồn tại');
  await expect(titles()).toHaveText(['Còn']);
  await pinButton('Còn').click();
  await expect(win().getByRole('alert')).toHaveCount(0);

  await app().app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('meeting:setPinned');
    ipcMain.handle('meeting:setPinned', () => {
      throw new Error('đĩa đầy');
    });
  });
  await unpinButton('Còn').click();
  await expect(win().getByRole('alert')).toContainText('Không lưu được');
  await expect(unpinButton('Còn')).toBeVisible();
});

test('SRS-NFR-01: cuộc họp kiểu cũ thêm nhãn và ghim được, trường khác không đổi', async () => {
  const old: Seed = { id: 'a', title: 'Biên bản cũ', status: 'done', speakerNames: { '1': 'Tuấn' }, la: 1 };
  await open([old]);
  await pinButton('Biên bản cũ').click();
  await expect(unpinButton('Biên bản cũ')).toBeVisible();
  await review('Biên bản cũ');
  await expect(win().getByText('Chưa có nhãn')).toBeVisible();
  await addTag('mới');
  await expect(tagTexts()).toHaveText(['mới']);
  expect(await json('a')).toEqual({ ...old, pinned: true, tags: ['mới'] });
});

test('SRS-NFR-04: trọn luồng thêm, gỡ, ghim, lọc, bỏ ghim bằng bàn phím, tiếng Anh', async () => {
  await open([meeting('a', 'Alpha', 1), meeting('b', 'Beta', 2)], 'en');
  const press = (k: string): Promise<void> => win().keyboard.press(k);
  const reviewNav = win().locator('.meeting-row').filter({ hasText: 'Alpha' });
  await reviewNav.getByRole('button', { name: 'Review' }).focus();
  await press('Enter');

  await expect(tagInput()).toBeVisible();
  await win().getByTestId('title').focus();
  for (let i = 0; i < 3; i++) await press('Tab'); // Rename, Copy Markdown, ô nhãn
  await expect(tagInput()).toBeFocused();
  await win().keyboard.type('client');
  await press('Enter');
  await expect(tagInput()).toHaveValue('');
  await win().keyboard.type('draft');
  await press('Tab');
  await expect(addButton()).toBeFocused();
  await press('Enter');
  await expect(tagTexts()).toHaveText(['client', 'draft']);
  await expect(tagInput()).toBeFocused();
  await press('Shift+Tab');
  await expect(win().getByRole('button', { name: 'Remove tag draft' })).toBeFocused();
  await press('Enter');
  await expect(tagTexts()).toHaveText(['client']);
  await expect(tagInput()).toBeFocused();

  await win().locator('.nav-item').nth(2).focus();
  await press('Enter');
  const pin = win().getByRole('button', { name: 'Pin Alpha', exact: true });
  const unpin = win().getByRole('button', { name: 'Unpin Alpha', exact: true });
  await pin.focus();
  await press('Enter');
  await expect(unpin).toBeFocused();
  await expect(titles()).toHaveText(['Alpha', 'Beta']);

  const chip = win().getByRole('group', { name: 'Filter by tag' }).getByRole('button', { name: 'client' });
  await chip.focus();
  await press('Space');
  await expect(titles()).toHaveText(['Alpha']);
  await unpin.focus();
  await press('Space');
  await expect(pin).toBeFocused();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
});
