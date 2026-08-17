// Định dạng thời lượng cho UI (phút/giây), song ngữ. Dùng cho phần "X không có
// transcript" (TC-Q1-009) và thời lượng cuộc họp.

import type { Lang } from '../i18n/index.js';

export function formatDuration(ms: number, lang: Lang): string {
  const totalSec = Math.round(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  const u = lang === 'vi' ? { m: 'phút', s: 'giây' } : { m: 'min', s: 'sec' };
  if (min === 0) return `${sec} ${u.s}`;
  if (sec === 0) return `${min} ${u.m}`;
  return `${min} ${u.m} ${sec} ${u.s}`;
}
