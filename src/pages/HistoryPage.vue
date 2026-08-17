<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useI18n, goTo } from '../app-state.js';
import type { Meeting } from '../../electron/main/store.js';

const { t } = useI18n();
const meetings = ref<Meeting[]>([]);

async function load(): Promise<void> {
  meetings.value = await window.api.listMeetings();
}
onMounted(load);

function fmtDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
async function remove(id: string): Promise<void> {
  await window.api.deleteMeeting(id);
  await load();
}
</script>

<template>
  <div>
    <h2>{{ t('nav.history') }}</h2>
    <p class="muted">{{ t('history.count', { n: meetings.length }) }}</p>
    <p v-if="meetings.length === 0" class="muted">{{ t('history.empty') }}</p>
    <div v-for="m in meetings" :key="m.id" class="segment row" style="justify-content: space-between">
      <div>
        <div>{{ m.title }}</div>
        <div class="who">{{ t('status.' + m.status) }} · {{ fmtDuration(m.durationMs) }}</div>
      </div>
      <div class="row">
        <button @click="goTo('review', m.id)">{{ t('nav.review') }}</button>
        <button class="danger" @click="remove(m.id)">{{ t('action.delete') }}</button>
      </div>
    </div>
  </div>
</template>
