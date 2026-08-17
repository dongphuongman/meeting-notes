// Ranh giới của lớp ASR. `ASRProvider` là interface DUY NHẤT mà một provider
// phải thoả (Soniox hôm nay, Whisper offline sau này) — session.ts, ipc.ts, UI
// không cần biết provider nào. Đây là chỗ để cắm provider offline về sau mà
// không phải sửa phần còn lại.

/** Một segment đã chốt. Khoá người nói là `speakerId` ("1", "2"), KHÔNG phải
 *  tên hiển thị — tên hiển thị lưu ở meeting.speakerNames, áp lúc render. */
export interface Segment {
  speakerId: string;
  text: string;
  startMs: number;
  endMs: number;
}

/** Vòng đời phiên ASR (mục 2.3): idle → connecting → listening ⇄ reconnecting → error; → finished. */
export type ASRState = 'idle' | 'connecting' | 'listening' | 'reconnecting' | 'finished' | 'error';

/** error_type của Soniox — phân nhánh theo đây (ổn định), KHÔNG theo error_message. */
export type SonioxErrorType =
  | 'unauthenticated'
  | 'api_key_budget_exhausted'
  | 'account_budget_exhausted'
  | 'limit_exceeded'
  | 'service_unavailable'
  | 'internal_error'
  | 'request_timeout'
  | 'max_duration_reached';

export interface ASRError {
  message: string;
  recoverable: boolean;
  errorType?: string;
  code?: number;
}

export interface ASRCallbacks {
  /** Segment đã chốt (FR-07). Session ghi ngay xuống đĩa (FR-08). */
  onSegment?(seg: Segment): void;
  /** Text tạm chưa chốt (FR-06). KHÔNG ghi đĩa — thay thế toàn bộ mỗi lần. */
  onPartial?(text: string, speakerId: string): void;
  onStateChange?(state: ASRState): void;
  onError?(err: ASRError): void;
  /** QĐ-01: byte audio KHÔNG gửi được lên mạng (ASR chết/đang nối lại). Session
   *  vẫn ghi WAV; con số này để đếm droppedAudioMs và báo người dùng. */
  onDroppedAudio?(bytes: number): void;
  onReconnect?(attempt: number, delayMs: number): void;
}

export interface ASRProvider {
  /** Bắt đầu kết nối. Trả về ngay; tiến trình báo qua callbacks. */
  start(): Promise<void>;
  /** Đẩy một khối PCM s16le. KHÔNG BAO GIỜ throw; không listening thì bỏ phần
   *  gửi mạng và báo droppedAudio (BB-1). */
  pushAudio(pcm: Buffer): void;
  /** Dừng: gửi frame rỗng, chờ finished (có hạn), rồi đóng. Sau đó không
   *  callback nào chạy nữa (BB-4). */
  stop(): Promise<void>;
  readonly state: ASRState;
}
