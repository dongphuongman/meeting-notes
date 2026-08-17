/// <reference types="vite/client" />

// Khai báo module cho Single-File Component .vue để TS/vue-tsc hiểu import.
declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, never>, Record<string, never>, unknown>;
  export default component;
}

// window.api do preload (contextBridge) bơm vào — kiểu lấy từ preload.ts.
declare global {
  interface Window {
    api: import('../electron/main/preload.js').Api;
  }
}

export {};
