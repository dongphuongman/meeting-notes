// i18n Việt/Anh (FR-18). Catalog thuần + t() — không thêm thư viện. Đổi ngôn ngữ
// chỉ đổi nhãn UI; transcript và màu người nói (theo speakerId) KHÔNG đổi.

export type Lang = 'vi' | 'en';
export const LANGS: Lang[] = ['vi', 'en'];

type Dict = Record<string, string>;

const vi: Dict = {
  'app.title': 'AI Ghi chú cuộc họp',
  'nav.record': 'Ghi âm',
  'nav.review': 'Nhắc lại',
  'nav.history': 'Lịch sử',
  'nav.settings': 'Cài đặt',
  'action.start': 'Bắt đầu',
  'action.stop': 'Dừng',
  'action.generateSummary': 'Tạo tóm tắt',
  'action.regenerate': 'Tạo lại',
  'action.copyMarkdown': 'Sao chép Markdown',
  'action.save': 'Lưu',
  'action.rename': 'Đổi tên',
  'action.delete': 'Xoá',
  'summary.stale': 'Tên người nói đã đổi sau khi tạo tóm tắt.',
  'summary.generating': 'Đang tạo tóm tắt…',
  'settings.summaryKey': 'API key LLM tóm tắt',
  'settings.llmEndpoint': 'Endpoint LLM (OpenAI-compatible)',
  'settings.llmModel': 'Model LLM',
  'settings.llmHint': 'Để trống dùng mặc định. Local API (Ollama/LM Studio) không cần key.',
  'settings.asrProvider': 'Bộ chuyển văn bản (ASR)',
  'settings.asrSoniox': 'Soniox (đám mây)',
  'settings.asrWhisper': 'Whisper / OpenAI-compatible',
  'settings.whisperEndpoint': 'Endpoint (/v1/audio/transcriptions)',
  'settings.whisperModel': 'Model',
  'settings.whisperKey': 'API key (đám mây, tuỳ chọn)',
  'settings.whisperHint': 'Để trống endpoint dùng Whisper local (faster-whisper-server, cổng 8000, không cần key). Hoặc trỏ tới endpoint đám mây OpenAI-compatible (vd Qwen ASR) và nhập API key.',
  'settings.badEndpoint': 'Endpoint không hợp lệ. Chỉ chấp nhận http:// hoặc https:// (để trống dùng mặc định).',
  'status.recording': 'Đang ghi',
  'status.stopped': 'Đã dừng',
  'status.summarizing': 'Đang tóm tắt',
  'status.done': 'Xong',
  'status.error': 'Lỗi',
  'banner.asrDead': 'Mất kết nối tới dịch vụ chuyển văn bản. Bản ghi âm vẫn được lưu.',
  'recovery.prompt': 'Có cuộc họp chưa kết thúc do thoát đột ngột.',
  'recovery.recover': 'Khôi phục',
  'recovery.discard': 'Bỏ',
  'record.partial': 'Đang nghe…',
  'record.speaker': 'Người nói {id}',
  'record.source': 'Nguồn',
  'record.sourceMic': 'Mic',
  'record.sourceSystem': 'Hệ thống',
  'record.sourceBoth': 'Cả hai',
  'record.systemUnavailable': 'Không lấy được audio hệ thống — chỉ ghi mic.',
  'review.droppedAudio': '{time} không có transcript',
  'review.renameMeeting': 'Đổi tên cuộc họp',
  'summary.truncated': 'Đã bỏ {n} segment vì transcript quá dài.',
  'summary.confirm': 'Cuộc họp này cần {n} lượt gọi API. Tiếp tục?',
  'settings.apiKey': 'API key Soniox',
  'settings.saveKey': 'Lưu key',
  'settings.noKeystore': 'Hệ thống không có kho khoá an toàn. Key sẽ lưu dạng văn bản thường.',
  'settings.language': 'Ngôn ngữ',
  'history.count': '{n} cuộc họp',
  'history.empty': 'Chưa có cuộc họp nào',
  'summary.empty': 'Chưa có nội dung để tóm tắt',
  'error.noApiKey': 'Chưa cấu hình API key. Mở Cài đặt để nhập.',
  'error.noMic': 'Chưa được cấp quyền micro. Mở cài đặt hệ thống để bật.',
  'error.busy': 'Đang có phiên ghi khác chạy.',
};

const en: Dict = {
  'app.title': 'AI Meeting Notes',
  'nav.record': 'Record',
  'nav.review': 'Review',
  'nav.history': 'History',
  'nav.settings': 'Settings',
  'action.start': 'Start',
  'action.stop': 'Stop',
  'action.generateSummary': 'Generate summary',
  'action.regenerate': 'Regenerate',
  'action.copyMarkdown': 'Copy Markdown',
  'action.save': 'Save',
  'action.rename': 'Rename',
  'action.delete': 'Delete',
  'summary.stale': 'Speaker names changed after the summary was generated.',
  'summary.generating': 'Generating summary…',
  'settings.summaryKey': 'Summary LLM API key',
  'settings.llmEndpoint': 'LLM endpoint (OpenAI-compatible)',
  'settings.llmModel': 'LLM model',
  'settings.llmHint': 'Leave blank for default. Local APIs (Ollama/LM Studio) need no key.',
  'settings.asrProvider': 'Transcription (ASR)',
  'settings.asrSoniox': 'Soniox (cloud)',
  'settings.asrWhisper': 'Whisper / OpenAI-compatible',
  'settings.whisperEndpoint': 'Endpoint (/v1/audio/transcriptions)',
  'settings.whisperModel': 'Model',
  'settings.whisperKey': 'API key (cloud, optional)',
  'settings.whisperHint': 'Leave endpoint blank for local Whisper (faster-whisper-server, port 8000, no key). Or point to a cloud OpenAI-compatible endpoint (e.g. Qwen ASR) and enter an API key.',
  'settings.badEndpoint': 'Invalid endpoint. Only http:// or https:// is accepted (leave blank for default).',
  'status.recording': 'Recording',
  'status.stopped': 'Stopped',
  'status.summarizing': 'Summarizing',
  'status.done': 'Done',
  'status.error': 'Error',
  'banner.asrDead': 'Lost connection to the transcription service. Recording is still being saved.',
  'recovery.prompt': 'A meeting was left unfinished after an unexpected exit.',
  'recovery.recover': 'Recover',
  'recovery.discard': 'Discard',
  'record.partial': 'Listening…',
  'record.speaker': 'Speaker {id}',
  'record.source': 'Source',
  'record.sourceMic': 'Mic',
  'record.sourceSystem': 'System',
  'record.sourceBoth': 'Both',
  'record.systemUnavailable': 'System audio unavailable — recording mic only.',
  'review.droppedAudio': '{time} without transcript',
  'review.renameMeeting': 'Rename meeting',
  'summary.truncated': 'Dropped {n} segments (transcript too long).',
  'summary.confirm': 'This meeting needs {n} API calls. Continue?',
  'settings.apiKey': 'Soniox API key',
  'settings.saveKey': 'Save key',
  'settings.noKeystore': 'No secure keystore on this system. The key will be stored as plain text.',
  'settings.language': 'Language',
  'history.count': '{n} meetings',
  'history.empty': 'No meetings yet',
  'summary.empty': 'No content to summarize',
  'error.noApiKey': 'API key not configured. Open Settings to enter one.',
  'error.noMic': 'Microphone permission not granted. Open system settings to enable it.',
  'error.busy': 'Another recording session is already running.',
};

export const messages: Record<Lang, Dict> = { vi, en };

function interpolate(template: string, params: Record<string, string | number>): string {
  let out = template;
  // Không dùng regex để tránh rắc rối escape; thay '{key}' bằng giá trị.
  for (const [k, v] of Object.entries(params)) out = out.split('{' + k + '}').join(String(v));
  return out;
}

/** Dịch một key. Thiếu ở `lang` thì lùi về vi; thiếu hẳn thì trả chính key. */
export function t(lang: Lang, key: string, params?: Record<string, string | number>): string {
  const raw = messages[lang][key] ?? messages.vi[key] ?? key;
  return params ? interpolate(raw, params) : raw;
}
