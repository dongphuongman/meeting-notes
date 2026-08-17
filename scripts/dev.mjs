// Chạy dev: build main/preload (esbuild) → khởi động Vite dev server → mở Electron
// trỏ vào dev server (VITE_DEV_SERVER_URL). Renderer có HMR; sửa main thì Ctrl-C
// rồi chạy lại. Thoát Electron hoặc Ctrl-C sẽ dọn sạch mọi tiến trình con.
import { spawn } from 'node:child_process';

const DEV_URL = process.env.VITE_DEV_SERVER_URL ?? 'http://localhost:5173';
const children = [];

function run(cmd, args, opts = {}) {
  const p = spawn(cmd, args, { stdio: 'inherit', ...opts });
  children.push(p);
  return p;
}
function cleanup() {
  for (const p of children) {
    try {
      p.kill();
    } catch {
      /* ignore */
    }
  }
}
process.on('SIGINT', () => {
  cleanup();
  process.exit(0);
});
process.on('SIGTERM', () => {
  cleanup();
  process.exit(0);
});

async function waitForServer(url, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await fetch(url);
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  return false;
}

function buildMain() {
  return new Promise((resolve, reject) => {
    run('node', ['scripts/build-main.mjs']).on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`build-main lỗi (mã ${code})`)),
    );
  });
}

async function main() {
  console.log('› Build main + preload…');
  await buildMain();

  console.log('› Khởi động Vite dev server…');
  run('npx', ['vite']);

  if (!(await waitForServer(DEV_URL))) {
    console.error(`✗ Vite dev server không phản hồi ở ${DEV_URL}`);
    cleanup();
    process.exit(1);
  }

  console.log(`› Mở Electron (dev server: ${DEV_URL})`);
  run('npx', ['electron', 'dist/electron/main/index.js'], {
    env: { ...process.env, VITE_DEV_SERVER_URL: DEV_URL },
  }).on('exit', () => {
    cleanup();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error(err);
  cleanup();
  process.exit(1);
});
