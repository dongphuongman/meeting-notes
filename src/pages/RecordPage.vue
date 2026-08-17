<script setup lang="ts">
import { ref, onUnmounted } from 'vue';
import { useI18n, goTo } from '../app-state.js';
import { AudioCapture, type CaptureSource } from '../audio/capture.js';
import type { Segment } from '../../electron/main/asr/types.js';

// Trang Ghi âm: xin mic → capture đẩy PCM lên main → nghe sự kiện phiên để hiện
// transcript. Audio đi lên Soniox ở main; ở đây chỉ hiển thị.

const { t } = useI18n();

const recording = ref(false);
const segments = ref<Segment[]>([]);
const partial = ref<{ text: string; speakerId: string } | null>(null);
const asrDead = ref(false);
const errorMsg = ref('');
const source = ref<CaptureSource>('mic');
const systemUnavailable = ref(false);

let unsub: (() => void) | null = null;
const capture = new AudioCapture({
  getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
  getDisplayMedia: (c) => navigator.mediaDevices.getDisplayMedia(c),
  createAudioContext: (sr) => new AudioContext({ sampleRate: sr }),
  createWorkletNode: (ctx, name) => new AudioWorkletNode(ctx, name),
  workletUrl: import.meta.env.BASE_URL + 'pcm-worklet.js',
});
const SOURCES: CaptureSource[] = ['mic', 'system', 'both'];

async function probeMic(): Promise<boolean> {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((tr) => tr.stop());
    return true;
  } catch {
    return false;
  }
}

async function start(): Promise<void> {
  errorMsg.value = '';
  const hasMic = await probeMic();
  const outcome = await window.api.startRecording(hasMic);
  if (!outcome.ok) {
    errorMsg.value =
      outcome.reason === 'no_api_key'
        ? t('error.noApiKey')
        : outcome.reason === 'no_mic'
          ? t('error.noMic')
          : t('error.busy');
    return;
  }
  segments.value = [];
  partial.value = null;
  asrDead.value = false;
  unsub = window.api.onSessionEvent((evt) => {
    if (evt.type === 'segment') segments.value.push(evt.segment); // push: O(1), tránh copy cả mảng mỗi segment (P2)
    else if (evt.type === 'partial') partial.value = { text: evt.text, speakerId: evt.speakerId };
    else if (evt.type === 'asr_dead') asrDead.value = true;
  });
  // Thu theo nguồn đã chọn; báo rõ nếu audio hệ thống không lấy được (không im lặng ghi thiếu).
  const status = await capture.start((pcm) => window.api.pushAudio(pcm), source.value);
  systemUnavailable.value = (source.value === 'system' || source.value === 'both') && !status.system;
  recording.value = true;
}

async function stop(): Promise<void> {
  await capture.stop();
  const meeting = await window.api.stopRecording();
  recording.value = false;
  partial.value = null;
  unsub?.();
  unsub = null;
  if (meeting) goTo('review', meeting.id);
}

onUnmounted(() => {
  unsub?.();
  if (recording.value) void capture.stop();
});
</script>

<template>
  <div>
    <div class="row" style="justify-content: space-between">
      <h2>{{ t('nav.record') }}</h2>
      <div class="row">
        <label v-if="!recording" class="who">{{ t('record.source') }}</label>
        <select v-if="!recording" v-model="source" data-testid="source">
          <option v-for="s in SOURCES" :key="s" :value="s">
            {{ t('record.source' + s.charAt(0).toUpperCase() + s.slice(1)) }}
          </option>
        </select>
        <button v-if="!recording" class="primary" @click="start">{{ t('action.start') }}</button>
        <button v-else class="danger" @click="stop">{{ t('action.stop') }}</button>
      </div>
    </div>

    <div v-if="errorMsg" class="banner">{{ errorMsg }}</div>
    <div v-if="systemUnavailable" class="banner">{{ t('record.systemUnavailable') }}</div>
    <div v-if="asrDead" class="banner">{{ t('banner.asrDead') }}</div>

    <div class="segment" v-for="(seg, i) in segments" :key="i">
      <div class="who">{{ t('record.speaker', { id: seg.speakerId }) }}</div>
      <div>{{ seg.text }}</div>
    </div>
    <div v-if="partial" class="partial">{{ partial.text }}</div>
    <p v-if="!recording && segments.length === 0" class="muted">{{ t('record.partial') }}</p>
  </div>
</template>
