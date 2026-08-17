// Bộ regression (mục 4.2): các luồng mất dữ liệu, chỗ từng có bug thật của v1,
// và điểm tích hợp giữa hai module. Chạy nhanh trước mỗi lần phát hành.
//
// | Test case | Lý do vào bộ |
// | TC-E2E-001 | Bug đứt persistence của v1 |
// | TC-E2E-007 | Mất dữ liệu người dùng (crash) |
// | TC-RC-005  | Bug reconnect vô hạn của v1 |
// | TC-ST-005  | Hỏng dữ liệu (ghi nguyên tử) |
// | TC-SEC-001/002 | Lộ khoá |
// | TC-SEG-008 | Nhân đôi nội dung |
// | TC-Q1-001/002 | Mất bản ghi âm |
// | TC-Q2-002  | Xoá nhầm bản ghi không transcribe được |
// | TC-REN-004 | Cache mang tên cũ (sai âm thầm) |
// | "track còn SỐNG" | Bug thu âm chết của v1 |
import { spawnSync } from 'node:child_process';

const UNIT = 'TC-RC-005|TC-ST-005|TC-SEC-00|TC-SEG-008|TC-Q1-00|TC-Q2-002|TC-REN-004|track còn SỐNG';
const E2E = 'TC-E2E-001|TC-E2E-007';

const run = (label, cmd, args) => {
  console.log(`\n=== ${label} ===`);
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  return r.status ?? 1;
};

const results = [];
results.push(['unit/integration', run('Regression unit/integration', 'npx', ['vitest', 'run', '-t', UNIT])]);
results.push(['build:app', run('Build app cho E2E', 'npm', ['run', 'build:app'])]);
results.push(['e2e', run('Regression E2E', 'npx', ['playwright', 'test', '-g', E2E])]);

console.log('\n=== Tổng kết regression ===');
let failed = false;
for (const [name, code] of results) {
  console.log(`${code === 0 ? '✓' : '✗'} ${name}`);
  if (code !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
