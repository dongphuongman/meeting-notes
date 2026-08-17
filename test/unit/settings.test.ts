import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Settings } from '../../electron/main/settings.js';

// Cấu hình LLM tự đặt (endpoint/model) cho API OpenAI-compatible, kể cả local.

let dir: string;
let settings: Settings;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mn-set-'));
  settings = new Settings(join(dir, 'settings.json'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('Settings.getLLM / setLLM', () => {
  it('chưa đặt → rỗng', async () => {
    expect(await settings.getLLM()).toEqual({ endpoint: '', model: '' });
  });

  it('lưu rồi đọc lại đúng, cắt khoảng trắng', async () => {
    await settings.setLLM({ endpoint: '  http://localhost:11434/v1/chat/completions  ', model: ' llama3 ' });
    expect(await settings.getLLM()).toEqual({
      endpoint: 'http://localhost:11434/v1/chat/completions',
      model: 'llama3',
    });
  });

  it('ghi đè lần sau, không mất dữ liệu khác trong file', async () => {
    await settings.setLLM({ endpoint: 'http://a', model: 'm1' });
    await settings.setLLM({ endpoint: 'http://b', model: 'm2' });
    expect(await settings.getLLM()).toEqual({ endpoint: 'http://b', model: 'm2' });
  });
});

describe('Settings.getASR / setASR', () => {
  it('chưa đặt → mặc định soniox, endpoint/model rỗng', async () => {
    expect(await settings.getASR()).toEqual({ provider: 'soniox', endpoint: '', model: '' });
  });

  it('lưu whisper rồi đọc lại, cắt khoảng trắng', async () => {
    await settings.setASR({ provider: 'whisper', endpoint: '  http://localhost:8000/v1/audio/transcriptions ', model: ' base ' });
    expect(await settings.getASR()).toEqual({
      provider: 'whisper',
      endpoint: 'http://localhost:8000/v1/audio/transcriptions',
      model: 'base',
    });
  });

  it('provider lạ → về soniox (an toàn)', async () => {
    await settings.setASR({ provider: 'xxx' as 'soniox', endpoint: '', model: '' });
    expect((await settings.getASR()).provider).toBe('soniox');
  });

  it('setASR không đụng cấu hình LLM đã lưu', async () => {
    await settings.setLLM({ endpoint: 'http://llm-ep', model: 'llm-m' });
    await settings.setASR({ provider: 'whisper', endpoint: 'http://w-ep', model: 'w-m' });
    expect(await settings.getLLM()).toEqual({ endpoint: 'http://llm-ep', model: 'llm-m' });
    expect(await settings.getASR()).toEqual({ provider: 'whisper', endpoint: 'http://w-ep', model: 'w-m' });
  });
});

// S3: endpoint được fetch Ở MAIN (bỏ qua CSP renderer) → chỉ cho http/https,
// chặn scheme lạ (file:, javascript:…). Rỗng = dùng mặc định.
describe('Settings endpoint scheme (S3)', () => {
  it('setLLM/setASR từ chối scheme không phải http(s)', async () => {
    await expect(settings.setLLM({ endpoint: 'file:///etc/passwd', model: 'm' })).rejects.toThrow();
    await expect(settings.setLLM({ endpoint: 'javascript:alert(1)', model: 'm' })).rejects.toThrow();
    await expect(settings.setASR({ provider: 'whisper', endpoint: 'ftp://x/y', model: 'm' })).rejects.toThrow();
    await expect(settings.setASR({ provider: 'whisper', endpoint: 'không-phải-url', model: 'm' })).rejects.toThrow();
  });

  it('chấp nhận http/https và endpoint rỗng (dùng mặc định)', async () => {
    await settings.setLLM({ endpoint: 'https://api.moonshot.cn/v1/chat/completions', model: 'm' });
    await settings.setASR({ provider: 'whisper', endpoint: 'http://localhost:8000/v1/audio/transcriptions', model: 'm' });
    await settings.setASR({ provider: 'soniox', endpoint: '', model: '' });
    expect((await settings.getASR()).endpoint).toBe('');
  });
});
