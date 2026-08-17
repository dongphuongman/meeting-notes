import { defineConfig } from 'vitest/config';

// Unit (test/unit) và tích hợp (test/integration) dùng chung cấu hình này.
// CI tách hai bước bằng đường dẫn: `vitest run test/unit` rồi `vitest run test/integration`.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Fake server mở cổng thật; không chạy song song trong cùng file để cổng khỏi đá nhau.
    // Mỗi file test tự quản cổng ephemeral riêng nên vẫn an toàn khi chạy nhiều file.
    reporters: 'default',
    testTimeout: 10_000,
    hookTimeout: 10_000,
  },
});
