// Kiểu dữ liệu của protocol Soniox realtime — dùng chung giữa fake server và
// (sau này) asr/soniox.ts. Giữ ở một chỗ để hai bên không lệch nhau.
//
// Sự thật về protocol (từ CLAUDE.md và ARCHITECTURE.md):
// - Endpoint thật: wss://stt-rt.soniox.com/transcribe-websocket, model stt-rt-v5.
// - api_key nằm trong BẢN TIN JSON ĐẦU TIÊN (config), không phải HTTP header.
// - Audio là PCM s16le / 16000 Hz / mono, gửi bằng binary frame.
// - Kết thúc stream: client gửi FRAME RỖNG, server trả {finished: true} rồi đóng.
// - Diarization: mỗi token có field `speaker` dạng chuỗi "1", "2".
// - Lỗi: phân nhánh theo `error_type` (ổn định), KHÔNG theo `error_message`.

/** Bản tin config — bản tin JSON đầu tiên client gửi lên. */
export interface SonioxConfig {
  api_key: string;
  model: string;
  audio_format: string; // "pcm_s16le"
  sample_rate: number; // 16000
  num_channels: number; // 1
  enable_speaker_diarization?: boolean;
  [k: string]: unknown;
}

/** Một token trong response. `speaker` có thể thiếu (mặc định "1" ở lớp gom). */
export interface SonioxToken {
  text: string;
  is_final: boolean;
  speaker?: string;
  start_ms?: number;
  end_ms?: number;
  confidence?: number;
}

/** Response bình thường: một lô token. */
export interface SonioxTokensMessage {
  tokens: SonioxToken[];
  final_audio_proc_ms?: number;
  total_audio_proc_ms?: number;
}

/** Response báo đã xử lý xong toàn bộ audio (sau frame rỗng). */
export interface SonioxFinishedMessage {
  finished: true;
}

/**
 * Response lỗi. Client phân nhánh theo `error_type`.
 * `error_code` và `error_message` có mặt để đối chiếu/log, nhưng KHÔNG dùng để rẽ nhánh.
 */
export interface SonioxErrorMessage {
  error_type: SonioxErrorType;
  error_code: number;
  error_message: string;
}

export type SonioxServerMessage =
  | SonioxTokensMessage
  | SonioxFinishedMessage
  | SonioxErrorMessage;

/**
 * Các error_type theo bảng 2.5. `*_budget_exhausted` là họ tiền tố; ở đây liệt
 * kê biến thể hay gặp. Client match theo tiền tố cho họ budget.
 */
export type SonioxErrorType =
  | 'unauthenticated'
  | 'api_key_budget_exhausted'
  | 'account_budget_exhausted'
  | 'limit_exceeded'
  | 'service_unavailable'
  | 'internal_error'
  | 'request_timeout'
  | 'max_duration_reached';

/** Mã HTTP-ish mặc định cho mỗi error_type (chỉ để điền cho giống thật). */
export const DEFAULT_ERROR_CODES: Record<SonioxErrorType, number> = {
  unauthenticated: 401,
  api_key_budget_exhausted: 402,
  account_budget_exhausted: 402,
  limit_exceeded: 429,
  service_unavailable: 503,
  internal_error: 500,
  request_timeout: 408,
  max_duration_reached: 400,
};

export const SONIOX_PATH = '/transcribe-websocket';
