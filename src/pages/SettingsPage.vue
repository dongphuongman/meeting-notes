<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useI18n, lang, setLang } from '../app-state.js';
import { LANGS, type Lang } from '../i18n/index.js';

const { t } = useI18n();
const keyInput = ref('');
const hasKey = ref(false);
const savedMsg = ref('');
const summaryKeyInput = ref('');
const hasSummaryKey = ref(false);
const llmEndpoint = ref('');
const llmModel = ref('');
const asrProvider = ref<'soniox' | 'whisper'>('soniox');
const whisperEndpoint = ref('');
const whisperModel = ref('');
const asrKeyInput = ref('');
const hasAsrKey = ref(false);
const limits = window.api.limits();

async function refresh(): Promise<void> {
  hasKey.value = await window.api.hasApiKey();
  hasSummaryKey.value = await window.api.hasSummaryApiKey();
  const cfg = await window.api.getLLMConfig();
  llmEndpoint.value = cfg.endpoint;
  llmModel.value = cfg.model;
  const asr = await window.api.getASRConfig();
  asrProvider.value = asr.provider;
  whisperEndpoint.value = asr.endpoint;
  whisperModel.value = asr.model;
  hasAsrKey.value = await window.api.hasAsrApiKey();
}
onMounted(refresh);

async function saveLLMConfig(): Promise<void> {
  savedMsg.value = '';
  try {
    await window.api.setLLMConfig({ endpoint: llmEndpoint.value, model: llmModel.value });
    await refresh();
  } catch {
    savedMsg.value = t('settings.badEndpoint'); // endpoint không phải http(s)
  }
}

async function saveASRConfig(): Promise<void> {
  savedMsg.value = '';
  try {
    await window.api.setASRConfig({
      provider: asrProvider.value,
      endpoint: whisperEndpoint.value,
      model: whisperModel.value,
    });
    await refresh();
  } catch {
    savedMsg.value = t('settings.badEndpoint');
  }
}

async function saveAsrKey(): Promise<void> {
  const r = await window.api.setAsrApiKey(asrKeyInput.value);
  if (r.ok) {
    asrKeyInput.value = '';
    await refresh();
  } else {
    savedMsg.value = t('settings.noKeystore');
  }
}

async function saveKey(): Promise<void> {
  savedMsg.value = '';
  const r = await window.api.setApiKey(keyInput.value);
  if (r.ok) {
    keyInput.value = '';
    savedMsg.value = t('action.save') + ' ✓';
    await refresh();
  } else {
    // Không có kho khoá OS: báo rõ, chờ người dùng quyết (không âm thầm ghi).
    savedMsg.value = t('settings.noKeystore');
  }
}

async function saveSummaryKey(): Promise<void> {
  const r = await window.api.setSummaryApiKey(summaryKeyInput.value);
  if (r.ok) {
    summaryKeyInput.value = '';
    await refresh();
  }
}
</script>

<template>
  <div>
    <h2>{{ t('nav.settings') }}</h2>

    <section style="margin-bottom: 24px">
      <label class="who">{{ t('settings.asrProvider') }}</label>
      <div class="row">
        <button :class="{ primary: asrProvider === 'soniox' }" @click="asrProvider = 'soniox'; saveASRConfig()">
          {{ t('settings.asrSoniox') }}
        </button>
        <button :class="{ primary: asrProvider === 'whisper' }" @click="asrProvider = 'whisper'; saveASRConfig()">
          {{ t('settings.asrWhisper') }}
        </button>
      </div>
      <template v-if="asrProvider === 'whisper'">
        <label class="who" style="margin-top: 8px; display: block">{{ t('settings.whisperEndpoint') }}</label>
        <input v-model="whisperEndpoint" style="width: 100%" placeholder="http://localhost:8000/v1/audio/transcriptions" />
        <label class="who" style="margin-top: 8px; display: block">{{ t('settings.whisperModel') }}</label>
        <div class="row">
          <input v-model="whisperModel" style="flex: 1" placeholder="Systran/faster-whisper-small" />
          <button class="primary" @click="saveASRConfig">{{ t('action.save') }}</button>
        </div>
        <label class="who" style="margin-top: 8px; display: block">{{ t('settings.whisperKey') }}</label>
        <div class="row">
          <input v-model="asrKeyInput" type="password" :maxlength="200" style="flex: 1" />
          <button class="primary" @click="saveAsrKey">{{ t('settings.saveKey') }}</button>
        </div>
        <p class="muted">{{ hasAsrKey ? '●●●●●●' : '—' }}</p>
        <p class="muted">{{ t('settings.whisperHint') }}</p>
        <p v-if="savedMsg" class="muted">{{ savedMsg }}</p>
      </template>
    </section>

    <section v-if="asrProvider === 'soniox'" style="margin-bottom: 24px">
      <label class="who">{{ t('settings.apiKey') }}</label>
      <div class="row">
        <input v-model="keyInput" type="password" :maxlength="200" style="flex: 1" />
        <button class="primary" @click="saveKey">{{ t('settings.saveKey') }}</button>
      </div>
      <p class="muted">{{ hasKey ? '●●●●●●' : t('error.noApiKey') }}</p>
      <p v-if="savedMsg" class="muted">{{ savedMsg }}</p>
    </section>

    <section style="margin-bottom: 24px">
      <label class="who">{{ t('settings.summaryKey') }}</label>
      <div class="row">
        <input v-model="summaryKeyInput" type="password" :maxlength="200" style="flex: 1" />
        <button class="primary" @click="saveSummaryKey">{{ t('settings.saveKey') }}</button>
      </div>
      <p class="muted">{{ hasSummaryKey ? '●●●●●●' : t('error.noApiKey') }}</p>
    </section>

    <section style="margin-bottom: 24px">
      <label class="who">{{ t('settings.llmEndpoint') }}</label>
      <input v-model="llmEndpoint" style="width: 100%" placeholder="https://api.moonshot.cn/v1/chat/completions" />
      <label class="who" style="margin-top: 8px; display: block">{{ t('settings.llmModel') }}</label>
      <div class="row">
        <input v-model="llmModel" style="flex: 1" placeholder="moonshot-v1-8k" />
        <button class="primary" @click="saveLLMConfig">{{ t('settings.saveKey') }}</button>
      </div>
      <p class="muted">{{ t('settings.llmHint') }}</p>
      <p v-if="savedMsg" class="muted">{{ savedMsg }}</p>
    </section>

    <section style="margin-bottom: 24px">
      <label class="who">{{ t('settings.language') }}</label>
      <div class="row">
        <button
          v-for="l in LANGS"
          :key="l"
          :class="{ primary: lang === l }"
          @click="setLang(l as Lang)"
        >
          {{ l === 'vi' ? 'Tiếng Việt' : 'English' }}
        </button>
      </div>
    </section>

    <section>
      <p class="muted">
        max: {{ limits.meetingTitleMax }} / {{ limits.speakerNameMax }}
      </p>
    </section>
  </div>
</template>
