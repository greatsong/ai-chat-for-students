// 2026-12-17 윤리 점검 반영 회귀 테스트. 운영과 같은 createApp()을 임시 파일 DB(가상 자료)로 띄운다.
// - 모델을 비운 학생 요청이 학생 제한 모델로 가지 않는가(서버가 먼저 기본 모델을 정해 검사)
// - 실제 호출과 대화 기록에 서버가 정한 모델이 쓰이는가
// - 학생 요청에는 관리자 지시문이 비어 있거나 프로젝트 모드여도 고정 안전 문단이 붙는가
// - 교사 요청에는 지시문이 붙지 않는가(기존 동작 유지)
// AI 회사로는 아무 요청도 나가지 않는다: 프로바이더 모듈의 streamChat을 가짜로 바꾼다.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import jwt from 'jsonwebtoken';

const calls = [];
function fakeProvider(name) {
  return async () => {
    const actual = await vi.importActual(`../providers/${name}.js`);
    return {
      ...actual,
      streamChat: ({ model, systemPrompt, onDone }) => {
        calls.push({ provider: name, model, systemPrompt });
        onDone({ fullContent: '가짜 답변', inputTokens: 1, outputTokens: 1 });
      },
    };
  };
}
vi.mock('../providers/claude.js', fakeProvider('claude'));
vi.mock('../providers/gemini.js', fakeProvider('gemini'));
vi.mock('../providers/openai.js', fakeProvider('openai'));
vi.mock('../providers/solar.js', fakeProvider('solar'));

const SECRET = 'test-secret-for-ethics-1217';
let dir, server, base, db;
const ids = {
  student: crypto.randomUUID(),
  projectStudent: crypto.randomUUID(),
  teacher: crypto.randomUUID(),
};
const GEMINI_MODELS = ['gemini-helium', 'gemini-4-carbon', 'gemini-4-neon'];

const sign = (userId) => jwt.sign({ userId }, SECRET, { expiresIn: '1h' });

async function chat(userId, body) {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sign(userId)}` },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // SSE 응답
  }
  return { status: res.status, json, text };
}

async function setSetting(key, value) {
  await db.execute({
    sql: `INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`,
    args: [key, JSON.stringify(value)],
  });
}

async function seedUser(id, role, chatMode = 'normal') {
  await db.execute({
    sql: `INSERT INTO users (id, google_id, email, name, role, is_active, chat_mode) VALUES (?, ?, ?, ?, ?, 1, ?)`,
    args: [id, id, `${id}@danggok.hs.kr`, `가상-${role}`, role, chatMode],
  });
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ethics-1217-'));
  process.env.JWT_SECRET = SECRET;
  process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
  process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
  process.env.TURSO_AUTH_TOKEN = '';

  const { initDatabase } = await import('../db/database.js');
  db = await initDatabase();

  await seedUser(ids.student, 'student');
  await seedUser(ids.projectStudent, 'student', 'project');
  await seedUser(ids.teacher, 'teacher');

  // PD 12-03 결정과 같은 운영 모양: Gemini는 켜 두되 학생에게는 모든 Gemini 모델을 잠금
  await setSetting('enabled_providers', ['claude', 'gemini', 'openai', 'solar']);
  await setSetting('student_restricted_models', ['claude-opus-5-6', ...GEMINI_MODELS]);

  const { createApp } = await import('../app.js');
  await new Promise((resolve) => {
    server = createApp().listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
}, 30000);

afterAll(async () => {
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  calls.length = 0;
});

describe('모델을 비운 요청도 학생 제한 검사를 거친다', () => {
  for (const variant of [{}, { model: null }, { model: '' }]) {
    it(`학생 provider=gemini, model=${JSON.stringify(variant.model)} → 403, AI 호출 없음`, async () => {
      const res = await chat(ids.student, { message: '안녕', provider: 'gemini', ...variant });
      expect(res.status).toBe(403);
      expect(res.json.error).toContain('gemini-helium');
      expect(calls).toHaveLength(0);
    });
  }

  it('학생이 제한 모델을 직접 적어도 403 (기존 동작 유지)', async () => {
    const res = await chat(ids.student, {
      message: '안녕',
      provider: 'gemini',
      model: 'gemini-helium',
    });
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('교사는 모델을 비워도 Gemini 기본 모델로 호출된다 (교사 기능 유지)', async () => {
    const res = await chat(ids.teacher, { message: '안녕', provider: 'gemini' });
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ provider: 'gemini', model: 'gemini-helium' });
  });

  it('학생이 모델 없이 openai를 쓰면 기본 모델이 호출과 대화 기록에 같게 남는다', async () => {
    const res = await chat(ids.student, { message: '이차방정식 질문', provider: 'openai' });
    expect(res.status).toBe(200);
    expect(calls[0]).toMatchObject({ provider: 'openai', model: 'gpt-6.2-sol' });
    const row = await db.execute({
      sql: `SELECT provider, model FROM conversations WHERE user_id = ? AND provider = 'openai'`,
      args: [ids.student],
    });
    expect(row.rows[0].model).toBe('gpt-6.2-sol');
  });

  it('옛 화면이 옛 이름으로 Gemini를 요청해도 학생은 403', async () => {
    for (const model of ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-3.1-pro-preview']) {
      const res = await chat(ids.student, { message: '안녕', provider: 'gemini', model });
      expect(res.status).toBe(403);
    }
    expect(calls).toHaveLength(0);
  });

  it('옛 화면이 보낸 Claude 모델은 후속 모델로 호출되고 그 이름으로 기록된다', async () => {
    const res = await chat(ids.student, {
      message: '옛 화면 질문',
      provider: 'claude',
      model: 'claude-sonnet-5-5',
    });
    expect(res.status).toBe(200);
    expect(calls[0]).toMatchObject({ provider: 'claude', model: 'claude-sonnet-5-6' });
    const row = await db.execute({
      sql: `SELECT model FROM conversations WHERE user_id = ? AND title = '옛 화면 질문'`,
      args: [ids.student],
    });
    expect(row.rows[0].model).toBe('claude-sonnet-5-6');
  });

  it('허용목록에 기본 모델이 없으면 빈 모델 요청도 400', async () => {
    await setSetting('enabled_models', { solar: ['solar-mini4'] });
    const res = await chat(ids.teacher, { message: '안녕', provider: 'solar' });
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
    await setSetting('enabled_models', {});
  });
});

describe('학생 고정 안전 문단', () => {
  it('관리자 지시문이 있으면 그 뒤에 안전 문단이 붙는다', async () => {
    await setSetting('system_prompt', '학습만 돕는 도우미입니다.');
    const res = await chat(ids.student, { message: '안녕', provider: 'claude' });
    expect(res.status).toBe(200);
    const sp = calls[0].systemPrompt;
    expect(sp.startsWith('학습만 돕는 도우미입니다.')).toBe(true);
    for (const word of ['109', '1388', 'Wee 클래스', '담임 선생님', '112', '119']) {
      expect(sp).toContain(word);
    }
  });

  it('관리자 지시문이 비어 있어도 안전 문단은 붙는다', async () => {
    await setSetting('system_prompt', '');
    await chat(ids.student, { message: '안녕', provider: 'claude' });
    expect(calls[0].systemPrompt).toContain('1388');
  });

  it('프로젝트 모드 학생은 관리자 지시문 없이 안전 문단만 받는다', async () => {
    await setSetting('system_prompt', '학습만 돕는 도우미입니다.');
    await chat(ids.projectStudent, { message: '안녕', provider: 'claude' });
    const sp = calls[0].systemPrompt;
    expect(sp).not.toContain('학습만 돕는 도우미입니다.');
    expect(sp).toContain('109');
  });

  it('교사 요청에는 지시문이 붙지 않는다 (기존 동작 유지)', async () => {
    await chat(ids.teacher, { message: '안녕', provider: 'claude' });
    expect(calls[0].systemPrompt).toBe('');
  });
});
