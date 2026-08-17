// Biên dịch main process bằng esbuild. Hai đích khác format:
//  - main (index.ts): ESM — Electron 43 chạy được ESM ở main.
//  - preload (preload.ts): CJS — preload dưới sandbox:true BẮT BUỘC là CommonJS.
// `electron` để external (runtime cung cấp); `ws` và phần còn lại bundle vào.
import { build } from 'esbuild';
import { rm } from 'node:fs/promises';

const outdir = 'dist/electron/main';
await rm('dist/electron', { recursive: true, force: true });

const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  external: ['electron'],
  sourcemap: true,
  logLevel: 'info',
};

await Promise.all([
  build({
    ...common,
    entryPoints: ['electron/main/index.ts'],
    outfile: `${outdir}/index.js`,
    format: 'esm',
    // ws (CJS) gọi require('events'); bundle ESM không có require → chèn shim
    // createRequire để các require builtin nội bộ chạy được.
    banner: {
      js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
    },
  }),
  build({
    ...common,
    entryPoints: ['electron/main/preload.ts'],
    outfile: `${outdir}/preload.js`,
    format: 'cjs', // sandbox preload = CommonJS
  }),
]);

console.log('Đã build main (ESM) + preload (CJS) → dist/electron/main');
