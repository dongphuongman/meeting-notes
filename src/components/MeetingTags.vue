<script setup lang="ts">
// Nhãn của một cuộc họp (SRS-01). Trang cha gắn :key theo id nên chữ đang gõ và
// thông báo lỗi không lẫn sang cuộc họp khác.
import { computed, nextTick, ref } from 'vue';
import { useI18n } from '../app-state.js';
import { tagKey, tagsOf } from '../lib/history.js';
import type { Meeting } from '../../electron/main/store.js';
import type { MeetingUpdateResult } from '../../electron/main/meeting-meta.js';

type Failure = { reason: string; length?: number; max?: number };

const props = defineProps<{ meeting: Meeting }>();
const emit = defineEmits<{ updated: [meeting: Meeting] }>();

const { t } = useI18n();
const limits = window.api.limits();
const tags = computed(() => tagsOf(props.meeting));
const inputEl = ref<HTMLInputElement | null>(null);
const listEl = ref<HTMLElement | null>(null);
// Giữ mã lỗi thay vì câu chữ để đổi ngôn ngữ thì thông báo đổi theo.
const failure = ref<Failure | null>(null);

const errorText = computed(() => {
  const f = failure.value;
  if (!f) return '';
  const max = f.max ?? (f.reason === 'too_many' ? limits.tagsPerMeetingMax : limits.tagMax);
  return t('tag.error.' + f.reason, { length: f.length ?? 0, max });
});

async function run(request: Promise<MeetingUpdateResult>): Promise<boolean> {
  try {
    const r = await request;
    if (!r.ok) {
      failure.value = r;
      return false;
    }
    failure.value = null;
    emit('updated', r.meeting);
    return true;
  } catch {
    failure.value = { reason: 'failed' };
    return false;
  }
}

// Đọc thẳng từ ô, không dùng v-model: vModelText bỏ qua chữ bộ gõ chưa chốt.
async function add(): Promise<void> {
  const input = inputEl.value;
  if (!input) return;
  const typed = input.value;
  input.focus();
  // Chỉ xoá nếu trong lúc chờ người dùng chưa gõ thêm.
  if ((await run(window.api.addTag(props.meeting.id, typed))) && input.value === typed) input.value = '';
}

function onEnter(e: KeyboardEvent): void {
  // Enter để chốt chữ của bộ gõ (Telex/VNI) không phải lệnh thêm.
  if (e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  void add();
}

async function remove(tag: string, index: number): Promise<void> {
  if (!(await run(window.api.removeTag(props.meeting.id, tag)))) return;
  await nextTick();
  // Nút vừa bấm đã mất nên focus rơi về body; người dùng đã sang chỗ khác thì thôi.
  if (document.activeElement !== document.body) return;
  const next = listEl.value?.querySelectorAll('button')[index];
  (next ?? inputEl.value)?.focus();
}
</script>

<template>
  <section class="tag-editor" aria-labelledby="tag-editor-title">
    <div class="who">
      <span id="tag-editor-title">{{ t('history.tags') }}</span>
      ({{ tags.length }}/{{ limits.tagsPerMeetingMax }})
    </div>
    <p v-if="tags.length === 0" class="muted">{{ t('tag.none') }}</p>
    <ul v-else ref="listEl" class="meeting-tags" aria-labelledby="tag-editor-title">
      <li v-for="(tag, i) in tags" :key="tagKey(tag)">
        <span class="tag-text">{{ tag }}</span>
        <button
          type="button"
          class="tag-remove"
          :aria-label="t('tag.remove', { tag })"
          @click="remove(tag, i)"
        >
          ✕
        </button>
      </li>
    </ul>
    <div class="row tag-add">
      <input
        ref="inputEl"
        type="text"
        :aria-label="t('tag.new')"
        :placeholder="t('tag.new')"
        :aria-invalid="failure ? 'true' : undefined"
        :aria-describedby="failure ? 'tag-editor-error' : undefined"
        @keydown.enter="onEnter"
      />
      <button type="button" @click="add">{{ t('tag.add') }}</button>
    </div>
    <p v-if="failure" id="tag-editor-error" class="tag-error" role="alert" data-testid="tag-error">
      {{ errorText }}
    </p>
  </section>
</template>
