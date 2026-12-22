import { Router, type Request, type Response } from 'express';
import { config } from './config.js';
import { query } from './db.js';
import { BUCKETS, type Bucket } from './domain.js';
import { answerQuestion, moderateMessage } from './ai.js';
import {
  DEMO_MATCH_ID,
  appendDelivery,
  buildFacts,
  getBalls,
  getLeaderboard,
  getMatchRow,
  getRecentBalls,
  getScorecard,
  getState,
  toBallEvent,
  toPublicState,
} from './matchService.js';
import { broadcastLeaderboard, publish } from './publish.js';
import { randomOutcome } from './sim.js';
import { ensureUser, hashPassword, requireAdmin, requireAuth, signToken, verifyPassword, type AuthUser } from './auth.js';

export const router = Router();

function userPayload(user: AuthUser) {
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

function badRequest(res: Response, message: string): void {
  res.status(400).json({ error: 'bad_request', message });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

router.post('/api/auth/signup', async (req: Request, res: Response) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  const name = String(req.body?.name ?? '').trim();
  if (!EMAIL_RE.test(email)) return badRequest(res, 'A valid email is required.');
  if (password.length < 8) return badRequest(res, 'Password must be at least 8 characters.');
  if (name.length < 2 || name.length > 40) return badRequest(res, 'Name must be 2 to 40 characters.');

  const existing = await query('SELECT id FROM users WHERE email = $1', [email]);
  if (existing.rows.length > 0) {
    res.status(409).json({ error: 'email_taken', message: 'That email already has an account. Log in instead.' });
    return;
  }
  const hash = await hashPassword(password);
  const inserted = await query<{ id: string; email: string; name: string; role: string }>(
    "INSERT INTO users (email, name, password_hash, role) VALUES ($1,$2,$3,'fan') RETURNING id, email, name, role",
    [email, name, hash],
  );
  const row = inserted.rows[0];
  const user: AuthUser = { id: row.id, email: row.email, name: row.name, role: 'fan' };
  res.status(201).json({ token: signToken(user), user: userPayload(user) });
});

router.post('/api/auth/login', async (req: Request, res: Response) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  if (!email || !password) return badRequest(res, 'Email and password are required.');
  const found = await query<{ id: string; email: string; name: string; role: string; password_hash: string }>(
    'SELECT id, email, name, role, password_hash FROM users WHERE email = $1',
    [email],
  );
  const row = found.rows[0];
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    res.status(401).json({ error: 'invalid_credentials', message: 'Email or password is wrong.' });
    return;
  }
  const user: AuthUser = { id: row.id, email: row.email, name: row.name, role: row.role === 'admin' ? 'admin' : 'fan' };
  res.json({ token: signToken(user), user: userPayload(user) });
});

router.get('/api/auth/me', requireAuth, (req: Request, res: Response) => {
  res.json({ user: userPayload(req.user!) });
});

router.get('/api/matches', async (_req: Request, res: Response) => {
  const rows = await query('SELECT * FROM matches ORDER BY id');
  res.json({ matches: rows.rows.map((row) => toPublicState(row as any)) });
});

router.get('/api/matches/:id', async (req: Request, res: Response) => {
  const state = await getState(req.params.id);
  if (!state) {
    res.status(404).json({ error: 'not_found', message: 'No such match.' });
    return;
  }
  const scorecard = await getScorecard(req.params.id);
  res.json({ match: state, scorecard });
});

router.get('/api/matches/:id/balls', async (req: Request, res: Response) => {
  const since = Number(req.query.since ?? 0);
  const limit = Math.min(1000, Math.max(1, Number(req.query.limit ?? 200)));
  if (!Number.isFinite(since) || since < 0) return badRequest(res, 'since must be a non-negative number.');
  // ?tail=N is the first paint: the most recent N balls, still oldest-first.
  if (req.query.tail !== undefined) {
    const tail = Math.min(1000, Math.max(1, Number(req.query.tail)));
    const rows = await getRecentBalls(req.params.id, tail);
    res.json({ balls: rows.map(toBallEvent), count: rows.length, since: rows[0] ? Number(rows[0].seq) - 1 : 0 });
    return;
  }
  const balls = await getBalls(req.params.id, Math.floor(since), limit);
  res.json({ balls: balls.map(toBallEvent), count: balls.length, since: Math.floor(since) });
});

router.get('/api/matches/:id/scorecard', async (req: Request, res: Response) => {
  const scorecard = await getScorecard(req.params.id);
  if (!scorecard) {
    res.status(404).json({ error: 'not_found', message: 'No such match.' });
    return;
  }
  res.json({ scorecard });
});

router.get('/api/matches/:id/leaderboard', async (req: Request, res: Response) => {
  const rows = await getLeaderboard(req.params.id, 50);
  res.json({ leaderboard: rows, count: rows.length });
});

router.get('/api/matches/:id/predictions/me', requireAuth, async (req: Request, res: Response) => {
  const state = await getState(req.params.id);
  if (!state) {
    res.status(404).json({ error: 'not_found', message: 'No such match.' });
    return;
  }
  const mine = await query<{ innings: number; over_no: number; bucket: string; points: number | null }>(
    'SELECT innings, over_no, bucket, points FROM predictions WHERE match_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 20',
    [req.params.id, req.user!.id],
  );
  res.json({
    openOver: state.openOver,
    innings: state.innings,
    predictions: mine.rows.map((row) => ({
      innings: row.innings,
      over: row.over_no,
      bucket: row.bucket,
      points: row.points,
    })),
  });
});

router.post('/api/matches/:id/predictions', requireAuth, async (req: Request, res: Response) => {
  const matchId = req.params.id;
  const state = await getState(matchId);
  if (!state) {
    res.status(404).json({ error: 'not_found', message: 'No such match.' });
    return;
  }
  if (state.status !== 'live') {
    res.status(409).json({ error: 'match_not_live', message: 'This match is not accepting predictions.' });
    return;
  }
  const innings = Number(req.body?.innings);
  const over = Number(req.body?.over);
  const bucket = String(req.body?.bucket ?? '') as Bucket;
  if (!BUCKETS.includes(bucket)) return badRequest(res, 'bucket must be one of 0-5, 6-10, 11+.');
  if (!Number.isInteger(innings) || !Number.isInteger(over)) return badRequest(res, 'innings and over must be integers.');
  if (innings !== state.innings) {
    res.status(409).json({ error: 'stale_innings', message: 'That innings has finished.', innings: state.innings });
    return;
  }
  if (state.openOver === null || over !== state.openOver) {
    res.status(409).json({
      error: 'locked',
      message: 'That over has already started. Predictions are locked at the start of an over.',
      openOver: state.openOver,
    });
    return;
  }
  const inserted = await query<{ id: string; innings: number; over_no: number; bucket: string; points: number | null }>(
    `INSERT INTO predictions (match_id, user_id, innings, over_no, bucket)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (match_id, user_id, innings, over_no) DO NOTHING
     RETURNING id, innings, over_no, bucket, points`,
    [matchId, req.user!.id, innings, over, bucket],
  );
  if (inserted.rows.length === 0) {
    res.status(409).json({ error: 'already_predicted', message: 'You already predicted this over.', openOver: state.openOver });
    return;
  }
  const row = inserted.rows[0];
  res.status(201).json({
    prediction: { innings: row.innings, over: row.over_no, bucket: row.bucket, points: row.points },
    openOver: state.openOver,
  });
});

router.get('/api/matches/:id/chat', async (req: Request, res: Response) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 50)));
  const rows = await query<{ id: string; name: string; text: string; created_at: string; user_id: string | null }>(
    'SELECT id, name, text, created_at, user_id FROM chat_messages WHERE match_id = $1 ORDER BY id DESC LIMIT $2',
    [req.params.id, limit],
  );
  res.json({
    messages: rows.rows.reverse().map((row) => ({
      id: row.id,
      name: row.name,
      text: row.text,
      userId: row.user_id,
      ts: new Date(row.created_at).toISOString(),
    })),
  });
});

router.post('/api/matches/:id/chat', requireAuth, async (req: Request, res: Response) => {
  const matchId = req.params.id;
  const state = await getState(matchId);
  if (!state) {
    res.status(404).json({ error: 'not_found', message: 'No such match.' });
    return;
  }
  const text = String(req.body?.text ?? '').trim();
  if (!text) return badRequest(res, 'Message text is required.');
  if (text.length > config.chat.maxLength) return badRequest(res, `Message must be ${config.chat.maxLength} characters or fewer.`);

  // 5 messages per 10 seconds, counted from stored rows so it holds across instances.
  const recent = await query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM chat_messages
     WHERE match_id = $1 AND user_id = $2 AND created_at > now() - ($3::int * interval '1 millisecond')`,
    [matchId, req.user!.id, config.chat.windowMs],
  );
  if (recent.rows[0].count >= config.chat.max) {
    res.status(429).json({
      error: 'rate_limited',
      message: 'Slow down: 5 messages per 10 seconds.',
      retryAfterMs: config.chat.windowMs,
    });
    return;
  }

  const moderation = await moderateMessage(text);
  if (moderation.blocked) {
    res.status(422).json({ error: 'blocked', message: 'Message blocked by moderation.', reason: moderation.reason });
    return;
  }

  const inserted = await query<{ id: string; created_at: string }>(
    'INSERT INTO chat_messages (match_id, user_id, name, text) VALUES ($1,$2,$3,$4) RETURNING id, created_at',
    [matchId, req.user!.id, req.user!.name, text],
  );
  const message = {
    id: inserted.rows[0].id,
    name: req.user!.name,
    text,
    userId: req.user!.id,
    ts: new Date(inserted.rows[0].created_at).toISOString(),
  };
  res.status(201).json({ message });
  const { broadcast } = await import('./hub.js');
  broadcast(matchId, { type: 'chat', matchId, message });
});

router.post('/api/matches/:id/ask', async (req: Request, res: Response) => {
  const matchId = req.params.id;
  const question = String(req.body?.question ?? '').trim();
  if (!question) return badRequest(res, 'question is required.');
  if (question.length > 300) return badRequest(res, 'Question must be 300 characters or fewer.');
  const facts = await buildFacts(matchId);
  if (!facts) {
    res.status(404).json({ error: 'not_found', message: 'No such match.' });
    return;
  }
  const { answer, source } = await answerQuestion(question, facts);
  await query('INSERT INTO ask_logs (match_id, user_id, question, answer, source) VALUES ($1,$2,$3,$4,$5)', [
    matchId,
    req.user?.id ?? null,
    question,
    answer,
    source,
  ]);
  res.json({ answer, source, groundedOn: facts.text.split('\n').length });
});

router.post('/api/matches/:id/simulate', requireAdmin, async (req: Request, res: Response) => {
  const matchId = req.params.id;
  const row = await getMatchRow(matchId);
  if (!row) {
    res.status(404).json({ error: 'not_found', message: 'No such match.' });
    return;
  }
  const count = Math.min(20, Math.max(1, Number(req.body?.count ?? 1)));
  const balls: unknown[] = [];
  for (let i = 0; i < count; i += 1) {
    const current = await getMatchRow(matchId);
    if (!current || current.status !== 'live') break;
    const events = await appendDelivery(matchId, randomOutcome());
    await publish(events);
    for (const event of events) if (event.type === 'ball') balls.push(event);
  }
  await broadcastLeaderboard(matchId);
  res.json({ simulated: balls.length, balls });
});

router.post('/api/admin/seed', async (_req: Request, res: Response) => {
  // Idempotent seed used by deploy scripts and the README's test logins.
  await ensureUser({ ...config.seedAdmin, role: 'admin' });
  await ensureUser({ ...config.seedFan, role: 'fan' });
  res.json({ ok: true, admin: config.seedAdmin.email, fan: config.seedFan.email, matchId: DEMO_MATCH_ID });
});
