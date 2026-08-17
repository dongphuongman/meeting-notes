<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { view, lang, goTo, setLang, useI18n, type ViewName } from './app-state.js';
import RecordPage from './pages/RecordPage.vue';
import ReviewPage from './pages/ReviewPage.vue';
import HistoryPage from './pages/HistoryPage.vue';
import SettingsPage from './pages/SettingsPage.vue';
import type { Meeting } from '../electron/main/store.js';

const { t } = useI18n();
const pages = { record: RecordPage, review: ReviewPage, history: HistoryPage, settings: SettingsPage };
const current = computed(() => pages[view.value]);
const nav: ViewName[] = ['record', 'review', 'history', 'settings'];

// Khôi phục sau crash (FR-16): hỏi ngay khi mở app nếu có cuộc kẹt.
const unfinished = ref<Meeting[]>([]);
onMounted(async () => {
  unfinished.value = await window.api.listUnfinished();
});
async function recover(id: string): Promise<void> {
  await window.api.recoverMeeting(id);
  unfinished.value = unfinished.value.filter((m) => m.id !== id);
  goTo('review', id);
}
async function discard(id: string): Promise<void> {
  await window.api.discardUnfinished(id);
  unfinished.value = unfinished.value.filter((m) => m.id !== id);
}

function toggleLang(): void {
  setLang(lang.value === 'vi' ? 'en' : 'vi');
}
</script>

<template>
  <div class="app">
    <aside class="sidebar">
      <div class="brand">{{ t('app.title') }}</div>
      <button
        v-for="item in nav"
        :key="item"
        class="nav-item"
        :class="{ active: view === item }"
        @click="goTo(item)"
      >
        {{ t('nav.' + item) }}
      </button>
      <div style="margin-top: auto">
        <button class="nav-item" @click="toggleLang">
          {{ lang === 'vi' ? 'English' : 'Tiếng Việt' }}
        </button>
      </div>
    </aside>
    <main class="main">
      <div v-for="m in unfinished" :key="m.id" class="banner" data-testid="recovery">
        {{ t('recovery.prompt') }} — {{ m.title }}
        <div class="row" style="margin-top: 8px">
          <button class="primary" @click="recover(m.id)">{{ t('recovery.recover') }}</button>
          <button class="danger" @click="discard(m.id)">{{ t('recovery.discard') }}</button>
        </div>
      </div>
      <component :is="current" />
    </main>
  </div>
</template>
