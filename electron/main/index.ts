// Điểm vào main process: một cửa sổ, CSP chặt, single-instance, và bootstrap
// Store/Secrets/Session/IPC. API key ở lại main (safeStorage); renderer chạy
// sandbox, không nodeIntegration — đây là chỗ dựng ranh giới an ninh.

import { app, BrowserWindow, session as electronSession, shell, safeStorage, nativeImage } from 'electron';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Store, WavWriter } from './store.js';
import { Secrets } from './secrets.js';
import { Session } from './session.js';
import { SonioxASR } from './asr/soniox.js';
import {
  WhisperASR,
  HttpTranscriber,
  DEFAULT_WHISPER_ENDPOINT,
  DEFAULT_WHISPER_MODEL,
  type Transcriber,
} from './asr/whisper.js';
import { registerIpc, makeSessionEventForwarder } from './ipc.js';
import { buildCSP, SONIOX_WSS } from './csp.js';
import { HttpLLM } from './llm.js';
import { Settings } from './settings.js';
import type { LLMClient } from './summarizer.js';
import type { ASRCallbacks, ASRProvider } from './asr/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEV_SERVER = process.env['VITE_DEV_SERVER_URL'];
const isDev = !!DEV_SERVER;
// Điểm chèn cho E2E: trỏ Soniox sang fake server, và dùng userData riêng để test
// không đụng dữ liệu thật. Không có env thì chạy như bình thường.
const SONIOX_URL = process.env['SONIOX_URL'] ?? `${SONIOX_WSS}/transcribe-websocket`;
if (process.env['MN_USER_DATA']) app.setPath('userData', process.env['MN_USER_DATA']);

let mainWindow: BrowserWindow | null = null;
const getWindow = (): BrowserWindow | null => mainWindow;

/** Icon app. Bản đóng gói dùng icon do electron-builder nhúng; đây là để DEV
 *  (electron .) và Windows/Linux có icon cửa sổ. build-resources không nằm trong
 *  bundle đóng gói → existsSync guard, không có thì bỏ qua (dùng icon mặc định). */
function appIcon(): Electron.NativeImage | undefined {
  const p = join(__dirname, '../../../build-resources/icon.png');
  if (!existsSync(p)) return undefined;
  const img = nativeImage.createFromPath(p);
  return img.isEmpty() ? undefined : img;
}

/** LLM tóm tắt: E2E tiêm bản giả qua env; ngược lại dùng HTTP thật (Qwen/Kimi). */
function makeLLM(apiKey: string, endpoint: string, model: string): LLMClient {
  if (process.env['SUMMARY_FAKE']) {
    const text = process.env['SUMMARY_FAKE_TEXT'] ?? 'Đây là bản tóm tắt (giả cho E2E).';
    return { complete: async () => text };
  }
  return new HttpLLM(apiKey, { endpoint, model });
}

/** Transcriber Whisper: E2E tiêm bản giả qua env (như SUMMARY_FAKE); ngược lại
 *  gọi HTTP thật lên server local OpenAI-compatible. */
function makeTranscriber(endpoint: string, model: string, apiKey: string): Transcriber {
  if (process.env['WHISPER_FAKE']) {
    const text = process.env['WHISPER_FAKE_TEXT'] ?? 'Đoạn nhận dạng (giả cho E2E).';
    return { transcribe: async () => text };
  }
  return new HttpTranscriber({ endpoint, model, apiKey: apiKey || undefined });
}

/** Dựng provider ASR theo cấu hình. Đây là NƠI DUY NHẤT biết tên provider —
 *  session/ipc/UI chỉ thấy `ASRProvider`. Whisper local dùng transcriber HTTP;
 *  Soniox dùng WebSocket streaming. */
async function makeAsr(
  settings: Settings,
  apiKey: string,
  callbacks: ASRCallbacks,
): Promise<ASRProvider> {
  const cfg = await settings.getASR();
  if (cfg.provider === 'whisper') {
    const endpoint = cfg.endpoint || process.env['WHISPER_ENDPOINT'] || DEFAULT_WHISPER_ENDPOINT;
    const model = cfg.model || process.env['WHISPER_MODEL'] || DEFAULT_WHISPER_MODEL;
    return new WhisperASR({ transcriber: makeTranscriber(endpoint, model, apiKey), callbacks });
  }
  return new SonioxASR({ url: SONIOX_URL, apiKey, callbacks });
}

function bootstrapServices(): void {
  const userData = app.getPath('userData');
  const store = new Store(userData);
  const backend = safeStorage; // Keychain / DPAPI / libsecret — không phải khoá hardcode
  const secrets = new Secrets({ backend, filePath: join(userData, 'secrets.json') });
  const summarySecrets = new Secrets({ backend, filePath: join(userData, 'secrets-summary.json') });
  // Key cho ASR OpenAI-compatible đám mây (vd Qwen ASR). Whisper local để trống.
  const asrSecrets = new Secrets({ backend, filePath: join(userData, 'secrets-asr.json') });
  const settings = new Settings(join(userData, 'settings.json'));
  const session = new Session({
    store,
    createAsr: (apiKey, callbacks) => makeAsr(settings, apiKey, callbacks),
    createWav: (path) => WavWriter.create(path),
    now: () => Date.now(),
    newId: () => randomUUID(),
    onEvent: makeSessionEventForwarder(getWindow),
  });
  const cwEnv = process.env['SUMMARY_CONTEXT_WINDOW'];
  registerIpc({
    session,
    store,
    secrets,
    summarySecrets,
    settings,
    asrSecrets,
    makeLLM,
    // Whisper/OpenAI-compatible: key TUỲ CHỌN (local không cần; đám mây như Qwen
    // cần) → requiresKey=false, vẫn nạp key nếu người dùng đã lưu. Soniox bắt buộc.
    getStartKey: async () => {
      const asr = await settings.getASR();
      if (asr.provider === 'whisper') return { apiKey: await asrSecrets.getKey(), requiresKey: false };
      return { apiKey: await secrets.getKey(), requiresKey: true };
    },
    summaryContextWindow: cwEnv ? Number(cwEnv) : undefined,
    getWindow,
  });
}

function applyCSP(): void {
  const csp = buildCSP({ dev: isDev, devServer: DEV_SERVER });
  electronSession.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    cb({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp],
      },
    });
  });
}

/** Thu âm hệ thống (FR-02): Windows cấp audio loopback (WASAPI). macOS/Linux
 *  chưa cấp sẵn được → từ chối để renderer lùi về mic và báo rõ, không im lặng. */
function applyDisplayMediaHandler(): void {
  electronSession.defaultSession.setDisplayMediaRequestHandler((_req, callback) => {
    if (process.platform === 'win32') callback({ audio: 'loopback' });
    else callback({}); // không có nguồn → getDisplayMedia thất bại → capture lùi về mic
  });
}

async function createWindow(): Promise<void> {
  const icon = appIcon();
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    show: false,
    ...(icon ? { icon } : {}), // Windows/Linux: icon cửa sổ (macOS bỏ qua)
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Link ngoài mở bằng trình duyệt hệ thống, KHÔNG mở cửa sổ Electron mới.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:') || url.startsWith('http:')) void shell.openExternal(url);
    return { action: 'deny' };
  });

  // S2: chặn điều hướng top-level rời bundle app. Router là hand-rolled (không đổi
  // URL), nên mọi will-navigate tới URL khác trang hiện tại là bất thường → chặn;
  // nếu là http(s) thì mở ngoài. Reload (URL trùng) vẫn cho qua.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url === mainWindow?.webContents.getURL()) return;
    event.preventDefault();
    if (url.startsWith('https:') || url.startsWith('http:')) void shell.openExternal(url);
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  if (DEV_SERVER) {
    await mainWindow.loadURL(DEV_SERVER);
  } else {
    await mainWindow.loadFile(join(__dirname, '../../renderer/index.html'));
  }
}

// Single-instance: bấm mở lần hai thì focus cửa sổ cũ, không tạo phiên mới.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    // macOS: đặt icon Dock (bản dev không có bundle icon). Win/Linux dùng icon cửa sổ.
    if (process.platform === 'darwin') {
      const icon = appIcon();
      if (icon) app.dock?.setIcon(icon);
    }
    applyCSP();
    applyDisplayMediaHandler();
    bootstrapServices();
    void createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) void createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
