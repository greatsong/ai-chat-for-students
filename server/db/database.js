import crypto from 'crypto';
import { createClient } from '@libsql/client';

let client;

/**
 * 데이터베이스 초기화 (Turso libSQL)
 */
export async function initDatabase() {
  client = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
  });

  // 테이블 생성
  await client.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      google_id TEXT UNIQUE,
      email TEXT,
      name TEXT,
      avatar TEXT,
      role TEXT DEFAULT 'student',
      classroom_id TEXT,
      daily_limit INTEGER DEFAULT 100000,
      is_active INTEGER DEFAULT 0,
      privacy_agreed_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // 기존 테이블에 privacy_agreed_at 컬럼 추가 (이미 존재하면 무시)
  try {
    await client.execute(`ALTER TABLE users ADD COLUMN privacy_agreed_at TEXT`);
  } catch {
    // 이미 컬럼이 존재하면 무시
  }

  // 기존 테이블에 chat_mode 컬럼 추가 (학습 모드/프로젝트 모드 구분)
  try {
    await client.execute(`ALTER TABLE users ADD COLUMN chat_mode TEXT DEFAULT 'learning'`);
  } catch {
    // 이미 컬럼이 존재하면 무시
  }

  // 기존 테이블에 premium_models 컬럼 추가 (학생 개별 고급 모델 허용 예외, 0/1)
  try {
    await client.execute(`ALTER TABLE users ADD COLUMN premium_models INTEGER DEFAULT 0`);
  } catch {
    // 이미 컬럼이 존재하면 무시
  }

  // 세션 폐기용 토큰 버전. JWT의 tv와 다르면 인증을 거부한다. 기존 토큰은 tv가 없어 0으로 본다.
  try {
    await client.execute(`ALTER TABLE users ADD COLUMN token_version INTEGER DEFAULT 0`);
  } catch {
    // 이미 컬럼이 존재하면 무시
  }

  await client.execute(`
    CREATE TABLE IF NOT EXISTS classrooms (
      id TEXT PRIMARY KEY,
      name TEXT,
      teacher_id TEXT,
      join_code TEXT UNIQUE,
      settings TEXT DEFAULT '{}',
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT,
      provider TEXT,
      model TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  // 대화를 만든 시점의 역할. 교사가 해제되어 학생이 되어도 교사 시절 대화가 열람 대상이 되지 않게 한다.
  try {
    await client.execute(`ALTER TABLE conversations ADD COLUMN owner_role TEXT`);
  } catch {
    // 이미 컬럼이 존재하면 무시
  }
  await client.execute(`
    UPDATE conversations
    SET owner_role = (SELECT role FROM users WHERE users.id = conversations.user_id)
    WHERE owner_role IS NULL
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT,
      files TEXT DEFAULT '[]',
      image_url TEXT,
      code_result TEXT,
      input_tokens INTEGER,
      output_tokens INTEGER,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (conversation_id) REFERENCES conversations(id)
    )
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS usage_daily (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      date TEXT NOT NULL,
      provider TEXT NOT NULL,
      input_tokens INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      request_count INTEGER DEFAULT 0,
      image_count INTEGER DEFAULT 0,
      UNIQUE(user_id, date, provider),
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT DEFAULT '{}'
    )
  `);

  // 공유 토큰: 학생이 대화를 외부 평가 앱으로 넘길 때 발급하는 일회용 토큰.
  // 원문 토큰은 저장하지 않고 sha256 해시(token_hash)만 보관한다.
  // used_at 이 채워지면 사용 완료(1회용), expires_at 이 지나면 만료.
  await client.execute(`
    CREATE TABLE IF NOT EXISTS share_tokens (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      conversation_id TEXT NOT NULL,
      created_by TEXT NOT NULL,
      used_at TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (conversation_id) REFERENCES conversations(id)
    )
  `);

  // TTS/STT 사용량 컬럼 추가 (마이그레이션). 음성 기능은 2026-11에 제거했지만 지난 기록 보존을 위해 컬럼은 둔다
  for (const col of ['tts_count', 'stt_count']) {
    try {
      await client.execute(`ALTER TABLE usage_daily ADD COLUMN ${col} INTEGER DEFAULT 0`);
    } catch {
      // 이미 존재하면 무시
    }
  }

  // 인덱스 생성
  await client.execute(
    'CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id)',
  );
  await client.execute(
    'CREATE INDEX IF NOT EXISTS idx_conversations_user_updated ON conversations(user_id, updated_at)',
  );
  await client.execute(
    'CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id)',
  );
  await client.execute(
    'CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON messages(conversation_id, created_at)',
  );
  await client.execute(
    'CREATE INDEX IF NOT EXISTS idx_usage_daily_user_date ON usage_daily(user_id, date)',
  );
  await client.execute(
    'CREATE INDEX IF NOT EXISTS idx_usage_daily_user_date_provider ON usage_daily(user_id, date, provider)',
  );
  await client.execute(
    'CREATE INDEX IF NOT EXISTS idx_share_tokens_hash ON share_tokens(token_hash)',
  );

  // 기본 학급 삽입 (최초 실행 시)
  const classroomCount = await client.execute('SELECT COUNT(*) as count FROM classrooms');
  if (classroomCount.rows[0]?.count === 0) {
    await client.execute({
      sql: 'INSERT INTO classrooms (id, name, join_code) VALUES (?, ?, ?)',
      args: [crypto.randomUUID(), '기본 학급', 'DEFAULT'],
    });
  }

  // 기본 설정 삽입 (최초 실행 시)
  const defaultSettings = {
    enabled_providers: ['claude', 'gemini', 'openai', 'solar'],
    enabled_models: {
      // claude-opus-5-6은 학생 기본 노출에서 제외(카탈로그엔 있어 교사 웹에서 재추가 가능). 비용·속도 대비 Sonnet으로 충분.
      claude: ['claude-sonnet-5-6'],
      gemini: ['gemini-helium', 'gemini-4-carbon', 'gemini-4-neon'],
      openai: ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'],
      solar: ['solar-pro4', 'solar-mini4'],
    },
    image_generation_enabled: false,
    system_prompt:
      '당신은 당곡고등학교 학생들의 학습을 돕는 AI 도우미입니다. 오직 수업 및 학습과 관련된 내용에 대해서만 답변해주세요. 상담, 개인적인 고민, 학습과 무관한 잡담 등에는 정중히 거절하고 학습 관련 질문을 하도록 안내해주세요. 학생들이 스스로 생각하고 탐구할 수 있도록 도와주되, 답을 바로 알려주기보다는 사고 과정을 안내해주세요.',
    default_daily_limit: 100000,
    // 학생 요청 한 번에 AI에게 보내는 입력 토큰 상한. 넘으면 오래된 대화를 잘라 요약한다.
    student_input_budget: 60000,
    teacher_emails: [],
    // 코드 실행 도구 — 모두 기본 OFF로 시작 (점진적 활성화)
    code_execution_claude: false,
    code_execution_openai: false,
    // 'teacher' = 교사/관리자만 사용 가능 (기본), 'student' = 모든 사용자
    code_execution_max_role: 'teacher',
    // 학생 제한 모델 — enabled_models에 켜져 있어도 학생에게는 차단(교사·관리자·premium_models 예외 학생만 사용).
    // 상황에 따라 전체 학생에게 열려면 설정 페이지에서 잠금 해제.
    student_restricted_models: ['claude-opus-5-6', 'gemini-4-carbon', 'gemini-4-neon'],
  };

  for (const [key, value] of Object.entries(defaultSettings)) {
    await client.execute({
      sql: 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
      args: [key, JSON.stringify(value)],
    });
  }

  // 마이그레이션: 기존 enabled_models에 프로 모델 추가 (1회성).
  // 예전에는 매 기동마다 실행돼 교사가 빼도 재시작하면 다시 켜졌다. 플래그로 한 번만 실행한다.
  try {
    const flag = await client.execute({
      sql: "SELECT value FROM settings WHERE key = 'gemini_pro_added'",
      args: [],
    });
    const row = await client.execute({
      sql: "SELECT value FROM settings WHERE key = 'enabled_models'",
      args: [],
    });
    if (flag.rows.length === 0 && row.rows.length > 0) {
      const models = JSON.parse(row.rows[0].value);
      // 주의: openai 'pro' 추론 모델(gpt-5.4-pro 등)은 미노출 정책 — 추가하지 않는다.
      const additions = {
        // claude-opus-4-8은 더 이상 자동 추가하지 않음(학생 기본 제외). 교사가 웹에서 재추가.
        gemini: 'gemini-3.1-pro-preview',
      };
      let changed = false;
      for (const [provider, modelId] of Object.entries(additions)) {
        if (!models[provider]) models[provider] = [];
        if (!models[provider].includes(modelId)) {
          models[provider].push(modelId);
          changed = true;
        }
      }
      if (changed) {
        await client.execute({
          sql: "UPDATE settings SET value = ? WHERE key = 'enabled_models'",
          args: [JSON.stringify(models)],
        });
        console.log('마이그레이션: 프로 모델 활성화 완료 (gemini pro)');
      }
    }
    if (flag.rows.length === 0) {
      await client.execute({
        sql: 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
        args: ['gemini_pro_added', JSON.stringify(true)],
      });
    }
  } catch (e) {
    console.warn('enabled_models 마이그레이션 스킵:', e.message);
  }

  // 마이그레이션 (2026-06): OpenAI 'pro' 추론 모델 미노출.
  // gpt-5.5-pro / gpt-5.4-pro는 첫 토큰까지 ~3분간 무출력이라 SSE 연결이 끊겨
  // 학생에게 "응답 없음"으로 보인다. enabled_models에서 제거한다.
  try {
    const row = await client.execute({
      sql: "SELECT value FROM settings WHERE key = 'enabled_models'",
      args: [],
    });
    if (row.rows.length > 0) {
      const models = JSON.parse(row.rows[0].value);
      const removeOpenai = ['gpt-5.5-pro', 'gpt-5.4-pro'];
      if (Array.isArray(models.openai)) {
        const before = models.openai.length;
        models.openai = models.openai.filter((id) => !removeOpenai.includes(id));
        if (models.openai.length !== before) {
          await client.execute({
            sql: "UPDATE settings SET value = ? WHERE key = 'enabled_models'",
            args: [JSON.stringify(models)],
          });
          console.log('마이그레이션: OpenAI pro 추론 모델 미노출 처리 완료');
        }
      }
    }
  } catch (e) {
    console.warn('OpenAI pro 미노출 마이그레이션 스킵:', e.message);
  }

  // 마이그레이션 (2026-09-30): Claude Sonnet 5 → 5.5, GPT-5.6 Sol → GPT-6.1 Sol 교체.
  // 두 신모델을 각 프로바이더의 기본(1순위)으로 두고 구형은 카탈로그에서 은퇴시킨다.
  //   Sonnet 5.5는 Sonnet 5와 가격이 같다($2/$10).
  //   GPT-6.1 Sol은 5.6 Sol의 절반($2/$10)이고 기본이던 Terra($2/$12)보다도 싸다.
  // 'Sonnet 5 기본화'·'GPT-5.6 Terra 기본화' 마이그레이션(매 기동마다 1순위를 강제)을 대체한다.
  // student_restricted_models도 함께 바꿔 교사의 학생 잠금 설정을 유지한다.
  // 구형이 없는 DB는 변경하지 않으며, 교체 후 재실행돼도 매칭이 없어 멱등.
  const defaultModelSwaps = [
    { provider: 'claude', from: 'claude-sonnet-5', to: 'claude-sonnet-5-5' },
    { provider: 'openai', from: 'gpt-5.6-sol', to: 'gpt-6.1-sol' },
  ];
  for (const key of ['enabled_models', 'student_restricted_models']) {
    try {
      const row = await client.execute({
        sql: 'SELECT value FROM settings WHERE key = ?',
        args: [key],
      });
      if (row.rows.length === 0) continue;
      let value = JSON.parse(row.rows[0].value);
      const swappedIds = [];
      for (const { provider, from, to } of defaultModelSwaps) {
        const list = key === 'enabled_models' ? value[provider] : value;
        if (!Array.isArray(list) || !list.includes(from)) continue;
        const rest = list.filter((id) => id !== from && id !== to);
        if (key === 'enabled_models') {
          value = { ...value, [provider]: [to, ...rest] };
        } else {
          value = [...rest, to];
        }
        swappedIds.push(`${from} → ${to}`);
      }
      if (swappedIds.length === 0) continue;
      await client.execute({
        sql: 'UPDATE settings SET value = ? WHERE key = ?',
        args: [JSON.stringify(value), key],
      });
      console.log(`마이그레이션: ${key}에서 ${swappedIds.join(', ')} 교체 완료`);
    } catch (e) {
      console.warn(`Sonnet 5.5·GPT-6.1 Sol 교체 마이그레이션 스킵 (${key}):`, e.message);
    }
  }

  // 마이그레이션 (2026-07): 카탈로그에서 은퇴한 구형 모델을 enabled_models에서 제거.
  // 카탈로그(PROVIDERS)에 없는 모델은 학생 화면에 표시되지 않지만 DB에 잔존하면 혼란을 주므로 정리.
  try {
    const row = await client.execute({
      sql: "SELECT value FROM settings WHERE key = 'enabled_models'",
      args: [],
    });
    if (row.rows.length > 0) {
      const models = JSON.parse(row.rows[0].value);
      const retired = {
        claude: ['claude-sonnet-4-6'],
        gemini: ['gemini-3-flash-preview'],
        openai: ['gpt-5.4', 'gpt-5.5'],
      };
      let changed = false;
      for (const [provider, ids] of Object.entries(retired)) {
        if (Array.isArray(models[provider])) {
          const before = models[provider].length;
          models[provider] = models[provider].filter((id) => !ids.includes(id));
          if (models[provider].length !== before) changed = true;
        }
      }
      if (changed) {
        await client.execute({
          sql: "UPDATE settings SET value = ? WHERE key = 'enabled_models'",
          args: [JSON.stringify(models)],
        });
        console.log('마이그레이션: 구형 모델(enabled_models) 정리 완료');
      }
    }
  } catch (e) {
    console.warn('구형 모델 정리 마이그레이션 스킵:', e.message);
  }

  // 마이그레이션 (2026-07): 학생 기본 노출에서 Claude Opus 4.8 제외 (1회성).
  // 교육용 설명·대화는 Sonnet으로 충분/우세하고 opus는 비싸고 느림. 카탈로그엔 남겨두어
  // 교사가 웹(설정)에서 재추가할 수 있으며, 아래 플래그로 1번만 수행하므로 재추가는 유지된다.
  try {
    const flag = await client.execute({
      sql: "SELECT value FROM settings WHERE key = 'opus_student_default_removed'",
      args: [],
    });
    if (flag.rows.length === 0) {
      const row = await client.execute({
        sql: "SELECT value FROM settings WHERE key = 'enabled_models'",
        args: [],
      });
      if (row.rows.length > 0) {
        const models = JSON.parse(row.rows[0].value);
        if (Array.isArray(models.claude) && models.claude.includes('claude-opus-4-8')) {
          models.claude = models.claude.filter((id) => id !== 'claude-opus-4-8');
          await client.execute({
            sql: "UPDATE settings SET value = ? WHERE key = 'enabled_models'",
            args: [JSON.stringify(models)],
          });
          console.log('마이그레이션: 학생 기본에서 Claude Opus 4.8 제외 (교사 웹에서 재추가 가능)');
        }
      }
      await client.execute({
        sql: 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
        args: ['opus_student_default_removed', JSON.stringify(true)],
      });
    }
  } catch (e) {
    console.warn('Opus 제외 마이그레이션 스킵:', e.message);
  }

  // 마이그레이션 (2026-07): Claude Opus 4.8 → Opus 5 교체.
  // 카탈로그에서 4.8이 빠지므로, 교사가 4.8을 켜뒀던 학급은 enabled_models의 4.8을 5로 스왑해
  // 교사 의도(Opus 노출)를 유지한다. 4.8이 없던 DB는 아무것도 바꾸지 않는다(학생 기본 제외 정책 승계).
  // 4.8 제거 후에는 재실행돼도 매칭이 없어 멱등.
  try {
    const row = await client.execute({
      sql: "SELECT value FROM settings WHERE key = 'enabled_models'",
      args: [],
    });
    if (row.rows.length > 0) {
      const models = JSON.parse(row.rows[0].value);
      if (Array.isArray(models.claude) && models.claude.includes('claude-opus-4-8')) {
        models.claude = models.claude.filter((id) => id !== 'claude-opus-4-8');
        // 4.8을 켜뒀던 학급은 현재 Opus(5.5)로 바로 옮긴다 (5는 2026-09 카탈로그 은퇴)
        if (!models.claude.includes('claude-opus-5-5')) {
          models.claude.push('claude-opus-5-5');
        }
        await client.execute({
          sql: "UPDATE settings SET value = ? WHERE key = 'enabled_models'",
          args: [JSON.stringify(models)],
        });
        console.log('마이그레이션: enabled_models에서 Claude Opus 4.8 → Opus 5.5 교체 완료');
      }
    }
  } catch (e) {
    console.warn('Opus 5 교체 마이그레이션 스킵:', e.message);
  }

  // 마이그레이션 (2026-09): Claude Opus 5 → Opus 5.5 교체.
  // Opus 5.5가 같은 1M 컨텍스트에 20% 저렴해($4/$20) 카탈로그에서 5를 뺀다.
  // enabled_models와 student_restricted_models 양쪽을 스왑해 교사 설정(노출 여부·학생 잠금)을 그대로 유지한다.
  // 잠금 목록을 스왑하지 않으면 Opus 5.5가 학생에게 잠금 없이 열리므로 반드시 함께 바꾼다.
  // 5가 없는 DB는 변경하지 않으며, 스왑 후 재실행돼도 매칭이 없어 멱등.
  for (const key of ['enabled_models', 'student_restricted_models']) {
    try {
      const row = await client.execute({
        sql: 'SELECT value FROM settings WHERE key = ?',
        args: [key],
      });
      if (row.rows.length === 0) continue;
      const value = JSON.parse(row.rows[0].value);
      const list = key === 'enabled_models' ? value.claude : value;
      if (!Array.isArray(list) || !list.includes('claude-opus-5')) continue;
      const swapped = list.includes('claude-opus-5-5')
        ? list.filter((id) => id !== 'claude-opus-5')
        : list.map((id) => (id === 'claude-opus-5' ? 'claude-opus-5-5' : id));
      const next = key === 'enabled_models' ? { ...value, claude: swapped } : swapped;
      await client.execute({
        sql: 'UPDATE settings SET value = ? WHERE key = ?',
        args: [JSON.stringify(next), key],
      });
      console.log(`마이그레이션: ${key}에서 Claude Opus 5 → Opus 5.5 교체 완료`);
    } catch (e) {
      console.warn(`Opus 5.5 교체 마이그레이션 스킵 (${key}):`, e.message);
    }
  }

  // 마이그레이션 (2026-08): Solar Pro 3 → Pro 4 교체.
  // Upstage가 solar-pro4를 출시(2026-08-11)해 카탈로그에서 pro3가 빠지므로 enabled_models도 스왑.
  // pro3가 없던 DB는 변경하지 않으며, 스왑 후 재실행돼도 매칭이 없어 멱등.
  try {
    const row = await client.execute({
      sql: "SELECT value FROM settings WHERE key = 'enabled_models'",
      args: [],
    });
    if (row.rows.length > 0) {
      const models = JSON.parse(row.rows[0].value);
      if (Array.isArray(models.solar) && models.solar.includes('solar-pro3')) {
        models.solar = models.solar.filter((id) => id !== 'solar-pro3');
        if (!models.solar.includes('solar-pro4')) {
          models.solar.unshift('solar-pro4');
        }
        await client.execute({
          sql: "UPDATE settings SET value = ? WHERE key = 'enabled_models'",
          args: [JSON.stringify(models)],
        });
        console.log('마이그레이션: enabled_models에서 Solar Pro 3 → Pro 4 교체 완료');
      }
    }
  } catch (e) {
    console.warn('Solar Pro 4 교체 마이그레이션 스킵:', e.message);
  }

  // 마이그레이션 (2026-09): Gemini 3.8 Flash 활성화 + 구형 3.6 Flash 제거.
  // 3.8-flash가 최신 GA(2026-09-02)로 카탈로그 1순위가 되고 3.6-flash는 카탈로그에서 은퇴.
  // 3.8 추가는 플래그로 한 번만 한다(교사가 뺀 설정이 재시작 때 되살아나지 않게). 3.6 제거는 멱등이라 매번 해도 된다.
  try {
    const flag = await client.execute({
      sql: "SELECT value FROM settings WHERE key = 'gemini_38_flash_added'",
      args: [],
    });
    const row = await client.execute({
      sql: "SELECT value FROM settings WHERE key = 'enabled_models'",
      args: [],
    });
    if (row.rows.length > 0) {
      const models = JSON.parse(row.rows[0].value);
      if (!models.gemini) models.gemini = [];
      let changed = false;
      if (flag.rows.length === 0 && !models.gemini.includes('gemini-3.8-flash')) {
        models.gemini.unshift('gemini-3.8-flash');
        changed = true;
      }
      if (models.gemini.includes('gemini-3.6-flash')) {
        models.gemini = models.gemini.filter((id) => id !== 'gemini-3.6-flash');
        changed = true;
      }
      if (changed) {
        await client.execute({
          sql: "UPDATE settings SET value = ? WHERE key = 'enabled_models'",
          args: [JSON.stringify(models)],
        });
        console.log('마이그레이션: Gemini 3.8 Flash 활성화 및 3.6 Flash 제거 완료');
      }
    }
    if (flag.rows.length === 0) {
      await client.execute({
        sql: 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
        args: ['gemini_38_flash_added', JSON.stringify(true)],
      });
    }
  } catch (e) {
    console.warn('Gemini 3.8 Flash 마이그레이션 스킵:', e.message);
  }

  // 마이그레이션 (2026-11): 지원 종료·자동 라우팅된 모델을 후속 모델로 교체.
  //   gemini-3.7-flash → 3.8 Flash (2026-10-08부터 Google이 3.8로 자동 라우팅)
  //   solar-open2 → solar-mini4 (Upstage API가 '더 이상 지원하지 않는 모델'로 거부)
  //   gpt-5.6-terra → gpt-6.1-terra ($2/$12 → $1/$5), gpt-5.6-luna → gpt-6-luna ($0.10/$0.50)
  // 'Gemini 3.7 Flash 활성화'·'Solar Open2 활성화'(매 기동마다 구형을 다시 넣음)를 대체한다.
  // 같은 자리에서 바꿔 교사가 정한 순서를 유지하고, 후속 모델이 이미 있으면 구형만 뺀다.
  // student_restricted_models도 함께 바꿔 학생 잠금 설정을 유지한다. 구형이 없으면 변경 없음(멱등).
  const retiredModelSwaps = [
    { provider: 'gemini', from: 'gemini-3.7-flash', to: 'gemini-3.8-flash' },
    { provider: 'solar', from: 'solar-open2', to: 'solar-mini4' },
    { provider: 'openai', from: 'gpt-5.6-terra', to: 'gpt-6.1-terra' },
    { provider: 'openai', from: 'gpt-5.6-luna', to: 'gpt-6-luna' },
  ];
  for (const key of ['enabled_models', 'student_restricted_models']) {
    try {
      const row = await client.execute({
        sql: 'SELECT value FROM settings WHERE key = ?',
        args: [key],
      });
      if (row.rows.length === 0) continue;
      let value = JSON.parse(row.rows[0].value);
      const swappedIds = [];
      for (const { provider, from, to } of retiredModelSwaps) {
        const list = key === 'enabled_models' ? value[provider] : value;
        if (!Array.isArray(list) || !list.includes(from)) continue;
        const next = list.includes(to)
          ? list.filter((id) => id !== from)
          : list.map((id) => (id === from ? to : id));
        value = key === 'enabled_models' ? { ...value, [provider]: next } : next;
        swappedIds.push(`${from} → ${to}`);
      }
      if (swappedIds.length === 0) continue;
      await client.execute({
        sql: 'UPDATE settings SET value = ? WHERE key = ?',
        args: [JSON.stringify(value), key],
      });
      console.log(`마이그레이션: ${key}에서 ${swappedIds.join(', ')} 교체 완료`);
    } catch (e) {
      console.warn(`2026-11 모델 교체 마이그레이션 스킵 (${key}):`, e.message);
    }
  }

  // 마이그레이션 (2026-11): Gemini 4 Argon 추가 + 학생 잠금 (1회성).
  // Argon은 유료 티어 전용이고 단가가 높아($2/$10, 2026-12-01부터 $4/$20) Opus처럼 학생에게는 잠근다.
  // 아래 플래그로 1번만 수행하므로, 이후 교사가 웹에서 빼거나 잠금을 풀면 그 설정이 유지된다.
  try {
    const flag = await client.execute({
      sql: "SELECT value FROM settings WHERE key = 'gemini_argon_added'",
      args: [],
    });
    if (flag.rows.length === 0) {
      const row = await client.execute({
        sql: "SELECT value FROM settings WHERE key = 'enabled_models'",
        args: [],
      });
      if (row.rows.length > 0) {
        const models = JSON.parse(row.rows[0].value);
        const gemini = Array.isArray(models.gemini) ? models.gemini : [];
        if (!gemini.includes('gemini-4-argon')) {
          const flashIndex = gemini.indexOf('gemini-3.8-flash');
          const next = [...gemini];
          next.splice(flashIndex + 1, 0, 'gemini-4-argon');
          await client.execute({
            sql: "UPDATE settings SET value = ? WHERE key = 'enabled_models'",
            args: [JSON.stringify({ ...models, gemini: next })],
          });
        }
      }
      const restrictedRow = await client.execute({
        sql: "SELECT value FROM settings WHERE key = 'student_restricted_models'",
        args: [],
      });
      if (restrictedRow.rows.length > 0) {
        const restricted = JSON.parse(restrictedRow.rows[0].value);
        if (Array.isArray(restricted) && !restricted.includes('gemini-4-argon')) {
          await client.execute({
            sql: "UPDATE settings SET value = ? WHERE key = 'student_restricted_models'",
            args: [JSON.stringify([...restricted, 'gemini-4-argon'])],
          });
        }
      }
      await client.execute({
        sql: 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
        args: ['gemini_argon_added', JSON.stringify(true)],
      });
      console.log('마이그레이션: Gemini 4 Argon 추가 및 학생 잠금 완료');
    }
  } catch (e) {
    console.warn('Gemini 4 Argon 추가 마이그레이션 스킵:', e.message);
  }

  // 마이그레이션 (2026-12): 세 프로바이더 모델을 후속 모델로 교체.
  //   claude-sonnet-5-5 → 5.6, claude-opus-5-5 → 5.6 (가격 같음: $2/$10, $4/$20)
  //   gpt-6.1-sol → gpt-6.2-sol (가격 같음: $2/$10)
  //   gemini-3.8-flash → gemini-helium ($1.50/$7.50. 3.8 Flash도 2027-01-01부터 같은 값)
  //   gemini-4-argon → gemini-4-carbon (2026-12-15부터 Google이 Carbon으로 자동 라우팅, $4/$20)
  //   gemini-3.1-pro-preview → gemini-4-neon ($2/$12 → $3/$15)
  // 반드시 위 마이그레이션들보다 뒤에 둔다. 앞 단계가 새 DB에 구형을 넣어도 여기서 후속 모델로 정리된다.
  // 같은 자리에서 바꿔 교사가 정한 순서를 유지하고, 학생 잠금 목록도 함께 바꾼다.
  // 두 설정을 한 트랜잭션으로 저장해, 잠금 없이 후속 모델만 켜진 상태가 생기지 않게 한다.
  // Neon은 3.1 Pro보다 비싸므로 교체되는 그 한 번만 학생 잠금에 더한다(이후 교사가 풀면 유지).
  const successorSwaps = [
    { provider: 'claude', from: 'claude-sonnet-5-5', to: 'claude-sonnet-5-6' },
    { provider: 'claude', from: 'claude-opus-5-5', to: 'claude-opus-5-6' },
    { provider: 'openai', from: 'gpt-6.1-sol', to: 'gpt-6.2-sol' },
    { provider: 'gemini', from: 'gemini-3.8-flash', to: 'gemini-helium' },
    { provider: 'gemini', from: 'gemini-4-argon', to: 'gemini-4-carbon' },
    { provider: 'gemini', from: 'gemini-3.1-pro-preview', to: 'gemini-4-neon' },
  ];
  try {
    const result = await client.execute(
      "SELECT key, value FROM settings WHERE key IN ('enabled_models', 'student_restricted_models')",
    );
    const before = Object.fromEntries(result.rows.map((r) => [r.key, JSON.parse(r.value)]));
    const swapList = (list, { from, to }) =>
      list.includes(to)
        ? list.filter((id) => id !== from)
        : list.map((id) => (id === from ? to : id));

    const updates = [];
    const enabled = before.enabled_models;
    let neonSwapped = false;
    if (enabled && typeof enabled === 'object') {
      const next = { ...enabled };
      for (const swap of successorSwaps) {
        const list = next[swap.provider];
        if (!Array.isArray(list) || !list.includes(swap.from)) continue;
        next[swap.provider] = swapList(list, swap);
        if (swap.to === 'gemini-4-neon') neonSwapped = true;
      }
      updates.push(['enabled_models', enabled, next]);
    }
    const restricted = before.student_restricted_models;
    if (Array.isArray(restricted)) {
      let next = restricted;
      for (const swap of successorSwaps) {
        if (next.includes(swap.from)) next = swapList(next, swap);
      }
      if (neonSwapped && !next.includes('gemini-4-neon')) next = [...next, 'gemini-4-neon'];
      updates.push(['student_restricted_models', restricted, next]);
    }

    const changed = updates.filter(([, a, b]) => JSON.stringify(a) !== JSON.stringify(b));
    if (changed.length > 0) {
      await client.batch(
        changed.map(([key, , next]) => ({
          sql: 'UPDATE settings SET value = ? WHERE key = ?',
          args: [JSON.stringify(next), key],
        })),
        'write',
      );
      console.log(
        `마이그레이션: 2026-12 후속 모델 교체 완료 (${changed.map(([key]) => key).join(', ')})`,
      );
    }
  } catch (e) {
    console.warn('2026-12 후속 모델 교체 마이그레이션 스킵:', e.message);
  }

  console.log('Turso 데이터베이스 초기화 완료');
  return client;
}

/**
 * DB 클라이언트 반환
 */
export function getDb() {
  if (!client) {
    throw new Error('데이터베이스가 초기화되지 않았습니다. initDatabase()를 먼저 호출하세요.');
  }
  return client;
}

// 쿼리 타임아웃 기본값 (10초)
const DEFAULT_QUERY_TIMEOUT = 10_000;

/**
 * 쿼리에 타임아웃을 적용하는 래퍼
 */
function withTimeout(promise, timeoutMs = DEFAULT_QUERY_TIMEOUT) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`쿼리 타임아웃 (${timeoutMs}ms)`)), timeoutMs),
    ),
  ]);
}

/**
 * SQL 쿼리 실행 헬퍼 — SELECT (여러 행)
 */
export async function queryAll(sql, params = []) {
  const result = await withTimeout(getDb().execute({ sql, args: params }));
  return result.rows;
}

/**
 * SQL 쿼리 실행 헬퍼 — SELECT (한 행)
 */
export async function queryOne(sql, params = []) {
  const result = await withTimeout(getDb().execute({ sql, args: params }));
  return result.rows[0] || null;
}

/**
 * SQL 쿼리 실행 헬퍼 — INSERT/UPDATE/DELETE
 */
export async function run(sql, params = []) {
  await withTimeout(getDb().execute({ sql, args: params }));
}

/**
 * 여러 쓰기 쿼리를 하나의 트랜잭션으로 원자적 실행 (all-or-nothing)
 * 하나라도 실패하면 전체 롤백되어 부분 적용을 방지한다.
 * @param {Array<{sql: string, args: any[]}>} statements - 순서대로 실행할 쿼리 목록
 */
export async function batch(statements) {
  await withTimeout(getDb().batch(statements, 'write'));
}

/**
 * 설정값 조회
 */
/**
 * 교사·관리자가 학생 때 만든 대화를 이어 쓰면 그 대화를 교직원 대화로 바꾼다.
 * 교사 해제 뒤 교사 시절 메시지가 관리자 열람 대상이 되지 않게 한다.
 */
export async function markStaffConversation(conversationId, user) {
  if (user.role === 'student') return;
  await run(`UPDATE conversations SET owner_role = ? WHERE id = ? AND owner_role = 'student'`, [
    user.role,
    conversationId,
  ]);
}

/**
 * 대화 한 건을 지우는 문장 묶음. batch()로 실행해 일부만 지워지지 않게 한다.
 * 운영 Turso는 외래 키를 강제하므로 공유 토큰을 먼저 지워야 대화를 지울 수 있다.
 */
export function conversationDeleteStatements(conversationId) {
  return [
    { sql: 'DELETE FROM share_tokens WHERE conversation_id = ?', args: [conversationId] },
    { sql: 'DELETE FROM messages WHERE conversation_id = ?', args: [conversationId] },
    { sql: 'DELETE FROM conversations WHERE id = ?', args: [conversationId] },
  ];
}

export async function getSetting(key) {
  const row = await queryOne('SELECT value FROM settings WHERE key = ?', [key]);
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

/**
 * 설정값 저장
 */
export async function setSetting(key, value) {
  await run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, JSON.stringify(value)],
  );
}
