import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// Renderer Vue. root = src, output = dist/renderer để electron-builder gom cùng
// dist/electron. base './' để chạy được khi mở bằng file:// trong Electron.
export default defineConfig({
  root: 'src',
  base: './',
  // public/ nằm ở gốc dự án (chứa pcm-worklet.js), không phải src/public.
  publicDir: '../public',
  plugins: [vue()],
  build: {
    outDir: '../dist/renderer',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
  },
});
