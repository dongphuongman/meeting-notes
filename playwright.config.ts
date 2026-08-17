import { defineConfig } from '@playwright/test';

// E2E cho Electron. Phase 0 mới chỉ cấu hình; test thật (TC-E2E-*) viết ở Phase 5
// khi đã có electron/main/index.ts và bố cục UI chốt. E2E KHÔNG nằm trong CI —
// CI chỉ chạy typecheck → lint → unit → tích hợp (mục 4, Phase 0).
export default defineConfig({
  testDir: './test/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: 'list',
  timeout: 30_000,
  expect: { timeout: 5_000 },
});
