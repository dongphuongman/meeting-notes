// LLM client thật cho tóm tắt (FR-13). Dùng giao thức OpenAI-compatible mà cả
// Qwen (DashScope) lẫn Kimi (Moonshot) đều nói. Adapter ngoài — không unit-test
// ở đây (cần key thật); E2E dùng LLM giả tiêm qua env. Ánh xạ lỗi về đúng kiểu
// mà summarizer chờ (unauthorized / server_error / timeout / rỗng).

import { LLMError, type LLMClient } from './summarizer.js';

// Mặc định: Kimi (Moonshot). Người dùng đổi được trong Cài đặt (kể cả local API
// OpenAI-compatible như Ollama/LM Studio: http://localhost:11434/v1/chat/completions).
export const DEFAULT_LLM_ENDPOINT = 'https://api.moonshot.cn/v1/chat/completions';
export const DEFAULT_LLM_MODEL = 'moonshot-v1-8k';

export interface HttpLLMOptions {
  endpoint: string;
  model: string;
  timeoutMs?: number;
}

export class HttpLLM implements LLMClient {
  constructor(
    private readonly apiKey: string,
    private readonly opts: HttpLLMOptions,
  ) {}

  async complete(prompt: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs ?? 120_000);
    let res: Response;
    try {
      res = await fetch(this.opts.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: this.opts.model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.3,
        }),
        signal: controller.signal,
      });
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') throw new LLMError('timeout');
      throw new LLMError('server_error', e instanceof Error ? e.message : undefined);
    } finally {
      clearTimeout(timer);
    }

    if (res.status === 401 || res.status === 403) throw new LLMError('unauthorized');
    if (res.status >= 500) throw new LLMError('server_error', `HTTP ${res.status}`);
    if (!res.ok) throw new LLMError('server_error', `HTTP ${res.status}`);

    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return data.choices?.[0]?.message?.content ?? '';
  }
}
