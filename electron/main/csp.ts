// Content-Security-Policy cho renderer. connect-src là chốt an ninh: chỉ mở đúng
// các endpoint cần (NFR-06). Tách khỏi index.ts để test được mà không cần electron.
//
// Sự thật (README không được nói "no cloud upload"): audio đi lên Soniox,
// transcript đi lên LLM — nên hai origin này BẮT BUỘC có trong connect-src.

export const SONIOX_WSS = 'wss://stt-rt.soniox.com';
/** Endpoint LLM tóm tắt (Phase 6): Qwen (DashScope) và Kimi (Moonshot). */
export const LLM_HOSTS = ['https://dashscope.aliyuncs.com', 'https://api.moonshot.cn'];

export interface CSPOptions {
  dev?: boolean;
  devServer?: string;
  /** Origin bổ sung cho connect-src (ví dụ người dùng cấu hình endpoint LLM khác). */
  connectSrc?: string[];
}

export function buildCSP(opts: CSPOptions = {}): string {
  const connect = ["'self'", SONIOX_WSS, ...LLM_HOSTS, ...(opts.connectSrc ?? [])];
  if (opts.dev) {
    const ds = opts.devServer ?? 'http://localhost:5173';
    connect.push(ds, ds.replace(/^http/, 'ws')); // Vite HMR qua WebSocket
  }

  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    // Dev cần 'unsafe-inline' cho Vite HMR; prod khoá về 'self'.
    'script-src': opts.dev ? ["'self'", "'unsafe-inline'"] : ["'self'"],
    // Vue chèn <style scoped> inline → cần 'unsafe-inline' cho style.
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:'],
    'font-src': ["'self'"],
    'connect-src': connect,
    'worker-src': ["'self'"], // AudioWorklet nạp từ 'self'
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'frame-src': ["'none'"],
  };

  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(' ')}`)
    .join('; ');
}
