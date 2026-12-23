<script setup lang="ts">
import { ref, watch, computed, onMounted } from 'vue';
import { useI18n, openMeetingId, lang } from '../app-state.js';
import { buildMarkdown, speakerLabel } from '../lib/markdown.js';
import { formatDuration } from '../lib/format.js';
import MeetingTags from '../components/MeetingTags.vue';
import type { Meeting, Segment } from '../../electron/main/store.js';
import type { SummaryPlan } from '../../electron/main/summarizer.js';

const { t } = useI18n();
const meeting = ref<Meeting | null>(null);
const segments = ref<Segment[]>([]);
const copied = ref(false);
const generating = ref(false);
const progress = ref('');
const errorMsg = ref('');
const renameInputs = ref<Record<string, string>>({});
const titleInput = ref('');
const confirmPlan = ref<SummaryPlan | null>(null);
const truncatedCount = ref(0);

async function load(id: string | null): Promise<void> {
  if (!id) {
    meeting.value = null;
    segments.value = [];
    return;
  }
  const loaded = await window.api.getMeeting(id);
  const loadedSegments = await window.api.getSegments(id);
  // Đã chuyển sang cuộc khác trong lúc chờ thì bỏ kết quả này.
  if (openMeetingId.value !== id) return;
  meeting.value = loaded;
  segments.value = loadedSegments;
  titleInput.value = meeting.value?.title ?? '';
}
onMounted(() => load(openMeetingId.value));
watch(openMeetingId, (id) => void load(id));

// Các speakerId xuất hiện trong transcript (để dựng ô đổi tên).
const speakerIds = computed(() => [...new Set(segments.value.map((s) => s.speakerId))]);
const nameOf = (id: string): string => (meeting.value ? speakerLabel(meeting.value, id) : id);
const hasSummary = computed(() => !!meeting.value?.summary);

// Chỉ lấy `tags`: không gọi load() để giữ tên đang gõ dở, và không đè tóm tắt
// vừa tạo xong bằng bản cũ hơn.
function onTagsUpdated(updated: Meeting): void {
  if (meeting.value?.id !== updated.id || openMeetingId.value !== updated.id) return;
  meeting.value = { ...meeting.value, tags: updated.tags };
}

async function copyMarkdown(): Promise<void> {
  if (!meeting.value) return;
  await window.api.copyToClipboard(buildMarkdown(meeting.value, segments.value));
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}

async function generate(): Promise<void> {
  if (!meeting.value) return;
  // FR-30: ước lượng trước; > 3 lượt thì HỎI xác nhận, không tự chạy.
  const plan = await window.api.getSummaryPlan(meeting.value.id);
  if (plan.needsConfirmation) {
    confirmPlan.value = plan;
    return;
  }
  await runGenerate();
}

async function runGenerate(): Promise<void> {
  if (!meeting.value) return;
  confirmPlan.value = null;
  errorMsg.value = '';
  truncatedCount.value = 0;
  generating.value = true;
  const stop = window.api.onSummaryProgress((p) => {
    progress.value = `${p.phase} ${p.index}/${p.total}`;
  });
  const r = await window.api.generateSummary(meeting.value.id, lang.value);
  stop();
  generating.value = false;
  progress.value = '';
  if (r.ok) {
    truncatedCount.value = r.truncated ? r.droppedSegments : 0; // FR-33
    await load(meeting.value.id);
  } else {
    errorMsg.value = r.error.message; // KHÔNG có nội dung giả — báo lỗi thật
  }
}

async function renameMeetingTitle(): Promise<void> {
  if (!meeting.value) return;
  const r = await window.api.renameMeeting(meeting.value.id, titleInput.value);
  if (r.ok) await load(meeting.value.id);
  else errorMsg.value = r.message;
}

async function rename(id: string): Promise<void> {
  if (!meeting.value) return;
  const r = await window.api.renameSpeaker(meeting.value.id, id, renameInputs.value[id] ?? '');
  if (r.ok) {
    renameInputs.value[id] = '';
    await load(meeting.value.id);
  } else {
    errorMsg.value = r.message;
  }
}
</script>

<template>
  <div v-if="meeting">
    <div class="row review-head">
      <input v-model="titleInput" :maxlength="200" style="flex: 1; font-size: 1.2em" data-testid="title" />
      <button data-testid="rename-title" @click="renameMeetingTitle">{{ t('action.rename') }}</button>
      <button @click="copyMarkdown">{{ copied ? '✓' : t('action.copyMarkdown') }}</button>
    </div>

    <MeetingTags :key="meeting.id" :meeting="meeting" @updated="onTagsUpdated" />

    <div v-if="errorMsg" class="banner">{{ errorMsg }}</div>
    <div v-if="meeting.summaryStale" class="banner">{{ t('summary.stale') }}</div>
    <div v-if="meeting.droppedAudioMs > 0" class="banner" data-testid="dropped">
      {{ t('review.droppedAudio', { time: formatDuration(meeting.droppedAudioMs, lang) }) }}
    </div>
    <div v-if="truncatedCount > 0" class="banner">{{ t('summary.truncated', { n: truncatedCount }) }}</div>
    <div v-if="confirmPlan" class="banner" data-testid="confirm">
      {{ t('summary.confirm', { n: confirmPlan.apiCalls }) }}
      <div class="row" style="margin-top: 8px">
        <button class="primary" @click="runGenerate">{{ t('action.save') }}</button>
        <button @click="confirmPlan = null">✕</button>
      </div>
    </div>

    <div class="row" style="margin: 8px 0">
      <button class="primary" :disabled="generating" @click="generate">
        {{ hasSummary ? t('action.regenerate') : t('action.generateSummary') }}
      </button>
      <span v-if="generating" class="muted">{{ t('summary.generating') }} {{ progress }}</span>
    </div>

    <div v-if="hasSummary" class="segment" data-testid="summary">{{ meeting.summary }}</div>
    <p v-else class="muted">{{ t('summary.empty') }}</p>

    <!-- Đổi tên người nói (QĐ-05). -->
    <div v-for="id in speakerIds" :key="id" class="row speaker-row" style="margin: 4px 0">
      <span class="who" style="min-width: 120px">{{ nameOf(id) }}</span>
      <input v-model="renameInputs[id]" :maxlength="50" :placeholder="t('action.rename')" />
      <button @click="rename(id)">{{ t('action.rename') }}</button>
    </div>

    <div class="segment" v-for="(seg, i) in segments" :key="i">
      <div class="who">{{ nameOf(seg.speakerId) }}</div>
      <div>{{ seg.text }}</div>
    </div>
  </div>
  <p v-else class="muted">{{ t('history.empty') }}</p>
</template>
