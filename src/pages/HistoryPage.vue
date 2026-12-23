<script setup lang="ts">
import { ref, computed, nextTick, onMounted } from 'vue';
import { useI18n, goTo } from '../app-state.js';
import {
  SORT_KEYS,
  collectTags,
  numberOrZero,
  tagKey,
  tagsOf,
  viewMeetings,
  type SortKey,
} from '../lib/history.js';
import type { Meeting } from '../../electron/main/store.js';

const { t } = useI18n();
const meetings = ref<Meeting[]>([]);
const pinError = ref<'not_found' | 'failed' | null>(null);
const listEl = ref<HTMLElement | null>(null);
const searchEl = ref<HTMLInputElement | null>(null);
const loading = ref(true);
const loadFailed = ref(false);
// Trạng thái chỉ sống trong component: rời trang là về mặc định.
const selectedTag = ref<string | null>(null);
const sort = ref<SortKey>('newest');
const query = ref('');
// Không dùng v-model: vModelText của Vue bỏ qua sự kiện input khi
// e.target.composing = true (bộ gõ Telex/VNI chưa chốt chữ), nên danh sách
// không lọc theo chữ đang hiện trong ô. Tự gán query để lọc ngay.
function onInput(e: Event): void {
  query.value = (e.target as HTMLInputElement).value;
}
const tags = computed(() => collectTags(meetings.value));
const visible = computed(() =>
  viewMeetings(meetings.value, { query: query.value, tag: selectedTag.value, sort: sort.value }),
);

function toggleTag(key: string): void {
  selectedTag.value = selectedTag.value === key ? null : key;
}
// Tab vẫn đi qua từng nút; phím mũi tên là lối đi thêm giữa các nút nhãn.
function onTagKey(e: KeyboardEvent): void {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (step === undefined) return;
  e.preventDefault();
  const buttons = [...(e.currentTarget as HTMLElement).querySelectorAll('button')];
  const i = buttons.indexOf(e.target as HTMLButtonElement);
  buttons[(i + step + buttons.length) % buttons.length]?.focus();
}

async function load(): Promise<void> {
  try {
    meetings.value = await window.api.listMeetings();
    loadFailed.value = false;
  } catch {
    loadFailed.value = true;
  } finally {
    loading.value = false;
  }
  // Nhãn đang chọn không còn cuộc nào mang thì bỏ lọc.
  if (!tags.value.some((tag) => tag.key === selectedTag.value)) selectedTag.value = null;
}
onMounted(load);

function fmtDuration(ms: number): string {
  const s = Math.round(numberOrZero(ms) / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
async function remove(id: string): Promise<void> {
  await window.api.deleteMeeting(id);
  await load();
}

async function togglePin(m: Meeting): Promise<void> {
  const { id } = m;
  const button = document.activeElement;
  try {
    const r = await window.api.setPinned(id, m.pinned !== true);
    if (r.ok) {
      pinError.value = null;
      meetings.value = meetings.value.map((x) => (x.id === id ? { ...x, pinned: r.meeting.pinned } : x));
    } else {
      pinError.value = r.reason === 'not_found' ? 'not_found' : 'failed';
      await load();
    }
  } catch {
    pinError.value = 'failed';
    await load();
  }
  await nextTick();
  // Vue dời dòng trong DOM làm nút mất focus. Người dùng đã sang chỗ khác thì thôi.
  if (document.activeElement !== button && document.activeElement !== document.body) return;
  const pin = listEl.value?.querySelector<HTMLElement>(`[data-pin-id="${CSS.escape(id)}"]`);
  (pin ?? searchEl.value)?.focus();
  pin?.scrollIntoView({ block: 'nearest' });
}
</script>

<template>
  <div>
    <h2>{{ t('nav.history') }}</h2>
    <div class="history-toolbar">
      <input
        ref="searchEl"
        :value="query"
        @input="onInput"
        type="search"
        class="history-search"
        :aria-label="t('history.search')"
        :placeholder="t('history.search')"
      />
      <select v-model="sort" :aria-label="t('history.sort')">
        <option v-for="key in SORT_KEYS" :key="key" :value="key">{{ t('history.sort.' + key) }}</option>
      </select>
    </div>
    <div
      v-if="tags.length > 0"
      class="tag-filter"
      role="group"
      :aria-label="t('history.tagFilter')"
      @keydown="onTagKey"
    >
      <button type="button" class="chip" :aria-pressed="selectedTag === null" @click="selectedTag = null">
        {{ t('history.allTags') }}
      </button>
      <button
        v-for="tag in tags"
        :key="tag.key"
        type="button"
        class="chip"
        :aria-pressed="selectedTag === tag.key"
        @click="toggleTag(tag.key)"
      >
        {{ tag.label }}
      </button>
    </div>
    <p v-if="pinError" class="banner" role="alert">{{ t('history.pinError.' + pinError) }}</p>
    <p v-if="loading" class="muted" role="status">{{ t('history.loading') }}</p>
    <p v-else-if="loadFailed" class="banner" role="alert">{{ t('history.loadError') }}</p>
    <template v-else>
      <p class="muted">{{ t('history.count', { n: visible.length }) }}</p>
      <p v-if="meetings.length === 0" class="muted">{{ t('history.empty') }}</p>
      <p v-else-if="visible.length === 0" class="muted">{{ t('history.noMatch') }}</p>
    </template>
    <div ref="listEl">
      <div v-for="m in visible" :key="m.id" class="segment row meeting-row">
        <div class="meeting-info">
          <div>
            <span v-if="m.pinned === true" class="pinned-mark">{{ t('history.pinned') }}</span>
            <span class="meeting-title">{{ m.title }}</span>
          </div>
          <div class="who">{{ t('status.' + m.status) }} · {{ fmtDuration(m.durationMs) }}</div>
          <ul v-if="tagsOf(m).length > 0" class="meeting-tags" :aria-label="t('history.tags')">
            <li v-for="tag in tagsOf(m)" :key="tagKey(tag)">{{ tag }}</li>
          </ul>
        </div>
        <div class="row">
          <button
            type="button"
            :data-pin-id="m.id"
            :aria-label="t(m.pinned === true ? 'history.unpinLabel' : 'history.pinLabel', { title: m.title })"
            @click="togglePin(m)"
          >
            {{ t(m.pinned === true ? 'history.unpin' : 'history.pin') }}
          </button>
          <button @click="goTo('review', m.id)">{{ t('nav.review') }}</button>
          <button class="danger" @click="remove(m.id)">{{ t('action.delete') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>
