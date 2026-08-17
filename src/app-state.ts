// Trạng thái UI dùng chung: ngôn ngữ hiện tại và trang đang xem. Đổi ngôn ngữ
// chỉ đổi nhãn (FR-18) — không đụng transcript hay speakerId.

import { ref, computed } from 'vue';
import { t as translate, type Lang } from './i18n/index.js';

export type ViewName = 'record' | 'review' | 'history' | 'settings';

export const lang = ref<Lang>('vi');
export const view = ref<ViewName>('record');
/** Id cuộc họp đang mở ở trang Nhắc lại (null nếu chưa chọn). */
export const openMeetingId = ref<string | null>(null);

export function setLang(l: Lang): void {
  lang.value = l;
}

export function goTo(v: ViewName, meetingId: string | null = null): void {
  view.value = v;
  if (meetingId !== null) openMeetingId.value = meetingId;
}

/** t() đã gắn ngôn ngữ hiện tại; reactive theo `lang`. */
export function useI18n(): { t: (key: string, params?: Record<string, string | number>) => string } {
  return {
    t: (key, params) => translate(lang.value, key, params),
  };
}

export const isVietnamese = computed(() => lang.value === 'vi');
