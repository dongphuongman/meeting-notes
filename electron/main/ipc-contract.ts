// Hợp đồng IPC dùng chung giữa main (ipc.ts) và preload (preload.ts). Một nguồn
// duy nhất để hai phía không lệch kênh/kiểu — dự án đã nếm mùi "hai file cấu
// hình, một cái bị che". KHÔNG import 'electron' ở đây để cả hai context nạp được.
import { MEETING_TITLE_MAX, SPEAKER_NAME_MAX, TAG_MAX, TAGS_PER_MEETING_MAX } from './validation.js';

export const CH = {
  recordingStart: 'recording:start',
  recordingStop: 'recording:stop',
  audioChunk: 'recording:audio', // renderer → main (fire-and-forget)
  meetingsList: 'meetings:list',
  meetingGet: 'meetings:get',
  meetingSegments: 'meetings:segments',
  meetingDelete: 'meetings:delete',
  secretsSetKey: 'secrets:setKey',
  secretsSetKeyPlaintext: 'secrets:setKeyPlaintext',
  secretsHasKey: 'secrets:hasKey',
  secretsSetSummaryKey: 'secrets:setSummaryKey',
  secretsSetSummaryKeyPlaintext: 'secrets:setSummaryKeyPlaintext',
  secretsHasSummaryKey: 'secrets:hasSummaryKey',
  secretsSetAsrKey: 'secrets:setAsrKey',
  secretsSetAsrKeyPlaintext: 'secrets:setAsrKeyPlaintext',
  secretsHasAsrKey: 'secrets:hasAsrKey',
  summaryPlan: 'summary:plan',
  summaryGenerate: 'summary:generate',
  summaryProgress: 'summary:progress', // main → renderer
  speakerRename: 'speaker:rename',
  meetingRename: 'meeting:rename',
  meetingAddTag: 'meeting:addTag',
  meetingRemoveTag: 'meeting:removeTag',
  meetingSetPinned: 'meeting:setPinned',
  recoveryList: 'recovery:list',
  recoveryRecover: 'recovery:recover',
  recoveryDiscard: 'recovery:discard',
  settingsGetLLM: 'settings:getLLM',
  settingsSetLLM: 'settings:setLLM',
  settingsGetASR: 'settings:getASR',
  settingsSetASR: 'settings:setASR',
  clipboardWrite: 'clipboard:write',
  limitsGet: 'limits:get',
  sessionEvent: 'session:event', // main → renderer (webContents.send)
} as const;

/** Giới hạn độ dài (QĐ-06). UI và backend đọc cùng một hằng số (TC-LEN-016).
 *  Lấy TỪ validation.ts — một nguồn duy nhất, không hardcode lại (FR-49). */
export interface Limits {
  meetingTitleMax: number;
  speakerNameMax: number;
  tagMax: number;
  tagsPerMeetingMax: number;
}
export const LIMITS: Limits = {
  meetingTitleMax: MEETING_TITLE_MAX,
  speakerNameMax: SPEAKER_NAME_MAX,
  tagMax: TAG_MAX,
  tagsPerMeetingMax: TAGS_PER_MEETING_MAX,
};
