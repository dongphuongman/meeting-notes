// Cấu hình KHÔNG bí mật (khác Secrets): endpoint + model LLM tóm tắt, để người
// dùng tự trỏ tới bất kỳ API OpenAI-compatible nào — kể cả local (Ollama, LM
// Studio, llama.cpp). Lưu plaintext qua ghi nguyên tử. Endpoint rỗng → dùng mặc định.

import { readFile } from 'node:fs/promises';
import { writeJsonAtomic } from './store.js';

export interface LLMConfig {
  endpoint: string;
  model: string;
}

/** Chọn provider ASR + endpoint/model Whisper. 'soniox' (mặc định, streaming đám
 *  mây) hay 'whisper' (batch local OpenAI-compatible). endpoint/model rỗng →
 *  dùng mặc định ở index.ts (chỉ có nghĩa khi provider='whisper'). */
export type AsrProviderId = 'soniox' | 'whisper';
export interface AsrConfig {
  provider: AsrProviderId;
  endpoint: string;
  model: string;
}

interface SettingsFile {
  llm?: LLMConfig;
  asr?: AsrConfig;
}

/** S3: endpoint do người dùng đặt được fetch Ở MAIN (bỏ qua CSP renderer). Chỉ
 *  cho http/https; rỗng = dùng mặc định. Chặn scheme lạ (file:, javascript:…). */
function assertEndpoint(endpoint: string): void {
  const e = endpoint.trim();
  if (e === '') return;
  let protocol: string;
  try {
    protocol = new URL(e).protocol;
  } catch {
    throw new Error('Endpoint không hợp lệ (URL sai định dạng).');
  }
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new Error('Endpoint chỉ chấp nhận http:// hoặc https://');
  }
}

export class Settings {
  constructor(private readonly filePath: string) {}

  private async read(): Promise<SettingsFile> {
    try {
      return JSON.parse(await readFile(this.filePath, 'utf8')) as SettingsFile;
    } catch {
      return {};
    }
  }

  async getLLM(): Promise<LLMConfig> {
    const { llm } = await this.read();
    return { endpoint: llm?.endpoint ?? '', model: llm?.model ?? '' };
  }

  async setLLM(cfg: LLMConfig): Promise<void> {
    assertEndpoint(cfg.endpoint);
    const cur = await this.read();
    await writeJsonAtomic(this.filePath, { ...cur, llm: { endpoint: cfg.endpoint.trim(), model: cfg.model.trim() } });
  }

  async getASR(): Promise<AsrConfig> {
    const { asr } = await this.read();
    // Mặc định 'soniox' để tương thích ngược (chưa cấu hình = hành vi cũ).
    return {
      provider: asr?.provider === 'whisper' ? 'whisper' : 'soniox',
      endpoint: asr?.endpoint ?? '',
      model: asr?.model ?? '',
    };
  }

  async setASR(cfg: AsrConfig): Promise<void> {
    assertEndpoint(cfg.endpoint);
    const cur = await this.read();
    const provider: AsrProviderId = cfg.provider === 'whisper' ? 'whisper' : 'soniox';
    await writeJsonAtomic(this.filePath, {
      ...cur,
      asr: { provider, endpoint: cfg.endpoint.trim(), model: cfg.model.trim() },
    });
  }
}
