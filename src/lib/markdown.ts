// Xuất cuộc họp ra Markdown (FR-14). Hàm thuần, không phụ thuộc DOM — dùng cho
// nút "Sao chép Markdown" ở trang Nhắc lại. Tên hiển thị áp theo speakerNames;
// chưa đổi thì mặc định "Người nói {id}" (KHÔNG dùng tên làm khoá — QĐ ARCHITECTURE).

import type { Meeting, Segment } from '../../electron/main/store.js';

export function speakerLabel(meeting: Meeting, speakerId: string): string {
  return meeting.speakerNames[speakerId] ?? `Người nói ${speakerId}`;
}

export function buildMarkdown(meeting: Meeting, segments: Segment[]): string {
  const lines: string[] = [`# ${meeting.title}`, ''];
  if (meeting.summary) {
    lines.push(meeting.summary, '');
  }
  for (const s of segments) {
    lines.push(`**${speakerLabel(meeting, s.speakerId)}:** ${s.text}`);
  }
  return lines.join('\n');
}
