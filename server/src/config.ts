import 'dotenv/config';

function num(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  port: num(process.env.PORT, 8080),
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5433/postgres',
  databaseSsl: process.env.DATABASE_SSL === 'true',
  dbPoolMax: num(process.env.DB_POOL_MAX, 5),
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-secret-change-me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  seedAdmin: {
    email: (process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.dev').toLowerCase(),
    password: process.env.ADMIN_PASSWORD ?? 'AdminPass123!',
    name: 'Krikbuzz Admin',
  },
  seedFan: {
    email: (process.env.FAN_EMAIL ?? 'fan@krikbuzz.dev').toLowerCase(),
    password: process.env.FAN_PASSWORD ?? 'FanPass123!',
    name: 'Demo Fan',
  },
  // One ball every 2.4s: comfortably inside the brief's "at least one ball every 3 seconds".
  ballIntervalMs: Math.max(400, num(process.env.BALL_INTERVAL_MS, 2400)),
  oversPerInnings: Math.max(1, num(process.env.OVERS_PER_INNINGS, 5)),
  simulatorEnabled: (process.env.SIMULATOR ?? 'on').toLowerCase() !== 'off',
  llm: {
    provider: (process.env.LLM_PROVIDER ?? (process.env.GROQ_API_KEY ? 'groq' : process.env.GEMINI_API_KEY ? 'gemini' : 'none')).toLowerCase(),
    groqApiKey: process.env.GROQ_API_KEY ?? '',
    geminiApiKey: process.env.GEMINI_API_KEY ?? '',
    commentaryModel: process.env.LLM_COMMENTARY_MODEL ?? 'llama-3.1-8b-instant',
    askModel: process.env.LLM_ASK_MODEL ?? 'llama-3.3-70b-versatile',
    moderationModel: process.env.LLM_MODERATION_MODEL ?? 'llama-3.1-8b-instant',
    timeoutMs: num(process.env.LLM_TIMEOUT_MS, 4500),
  },
  chat: { max: 5, windowMs: 10_000, maxLength: 280 },
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
};
