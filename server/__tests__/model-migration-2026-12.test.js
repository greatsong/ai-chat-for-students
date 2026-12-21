// 2026-12 후속 모델 교체를 실제 initDatabase()로 검증한다(임시 파일 DB).
// - 켜 둔 모델과 학생 잠금이 후속 모델로 그대로 이어지는가 (잠금이 풀리면 비싼 모델이 학생에게 열린다)
// - 새 DB와 재기동에서 구형 모델이 되살아나지 않는가
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../utils/apiKeys.js', () => ({ getApiKey: async () => 'test-key' }));

import fs from 'fs';
import os from 'os';
import path from 'path';
import { createClient } from '@libsql/client';

let dir;
let url;

async function seedSettings(settings) {
  const db = createClient({ url });
  await db.execute(
    `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT DEFAULT '{}')`,
  );
  for (const [key, value] of Object.entries(settings)) {
    await db.execute({
      sql: 'INSERT INTO settings (key, value) VALUES (?, ?)',
      args: [key, JSON.stringify(value)],
    });
  }
  db.close();
}

async function boot() {
  process.env.TURSO_DATABASE_URL = url;
  process.env.TURSO_AUTH_TOKEN = '';
  const { initDatabase } = await import('../db/database.js');
  const client = await initDatabase();
  const read = async (key) => {
    const r = await client.execute({
      sql: 'SELECT value FROM settings WHERE key = ?',
      args: [key],
    });
    return r.rows[0] ? JSON.parse(r.rows[0].value) : null;
  };
  return { client, read };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-2026-12-'));
  url = `file:${path.join(dir, 'test.db')}`;
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('2026-12 후속 모델 교체', () => {
  it('켜 둔 순서와 학생 잠금을 유지한 채 후속 모델로 바꾼다', async () => {
    await seedSettings({
      enabled_models: {
        claude: ['claude-opus-5-5', 'claude-sonnet-5-5'],
        gemini: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-3.1-pro-preview'],
        openai: ['gpt-6-luna', 'gpt-6.1-sol'],
        solar: ['solar-pro4'],
      },
      student_restricted_models: ['claude-opus-5-5', 'gemini-3.8-flash', 'gemini-4-argon'],
      gemini_argon_added: true,
    });
    const { client, read } = await boot();
    expect(await read('enabled_models')).toEqual({
      claude: ['claude-opus-5-6', 'claude-sonnet-5-6'],
      gemini: ['gemini-helium', 'gemini-4-carbon', 'gemini-4-neon'],
      openai: ['gpt-6-luna', 'gpt-6.2-sol'],
      solar: ['solar-pro4'],
    });
    expect(await read('student_restricted_models')).toEqual([
      'claude-opus-5-6',
      'gemini-helium',
      'gemini-4-carbon',
      'gemini-4-neon',
    ]);
    client.close();
  });

  it('교체 뒤 교사가 잠금을 풀거나 모델을 빼면 재기동 후에도 유지된다', async () => {
    const enabled = { claude: ['claude-sonnet-5-6'], gemini: ['gemini-4-neon'] };
    await seedSettings({
      enabled_models: enabled,
      student_restricted_models: [],
      gemini_argon_added: true,
      gemini_pro_added: true,
      gemini_38_flash_added: true,
    });
    const { client, read } = await boot();
    expect(await read('enabled_models')).toEqual(enabled);
    expect(await read('student_restricted_models')).toEqual([]);
    client.close();
  });

  it('새 DB는 후속 모델만 켜지고 고급 모델은 학생에게 잠긴다', async () => {
    const { client, read } = await boot();
    const models = await read('enabled_models');
    expect(models.claude).toEqual(['claude-sonnet-5-6']);
    expect(models.gemini).toEqual(['gemini-helium', 'gemini-4-carbon', 'gemini-4-neon']);
    expect(models.openai).toEqual(['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna']);
    expect(await read('student_restricted_models')).toEqual([
      'claude-opus-5-6',
      'gemini-4-carbon',
      'gemini-4-neon',
    ]);
    client.close();
  });
});

describe('Gemini 생각 단계', () => {
  it.each([
    [undefined, 'gemini-helium', 'medium'],
    ['gemini-4-carbon', 'gemini-4-carbon', 'low'],
    ['gemini-4-neon', 'gemini-4-neon', 'low'],
    ['gemini-3.8-flash', 'gemini-3.8-flash', undefined],
  ])('%s 요청은 %s에 %s로 보낸다', async (model, expectedModel, level) => {
    const fetchMock = vi.fn(async () => {
      const body =
        'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"답"}]}}]}\n\n';
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const { streamChat } = await import('../providers/gemini.js');
      let done = null;
      await streamChat({
        messages: [{ role: 'user', parts: [{ text: '안녕' }] }],
        systemPrompt: '',
        model,
        onText: () => {},
        onDone: (r) => (done = r),
        onError: (e) => {
          throw e;
        },
      });
      expect(done.fullContent).toBe('답');
      const [url, init] = fetchMock.mock.calls[0];
      expect(String(url)).toContain(`/models/${expectedModel}:`);
      const sent = JSON.parse(init.body).generationConfig?.thinkingConfig?.thinkingLevel;
      expect(sent).toBe(level);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
