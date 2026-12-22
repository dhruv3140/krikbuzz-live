// Contract smoke test against a running server. Mirrors the brief's required endpoints.
import { WebSocket } from 'ws';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8099';
const WS_BASE = BASE.replace(/^http/, 'ws');
let failures = 0;

function check(name, condition, detail = '') {
  if (condition) {
    console.log(`PASS ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL ${name} ${detail}`);
  }
}

async function json(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers ?? {}) },
  });
  let body = null;
  try { body = await res.json(); } catch { /* empty */ }
  return { status: res.status, body };
}

function openSocket(since) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo&since=${since}`);
    const messages = [];
    const timer = setTimeout(() => resolve({ ws, messages }), 3000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      messages.push(msg);
      if (msg.type === 'state') {
        clearTimeout(timer);
        resolve({ ws, messages });
      }
    });
    ws.on('error', reject);
  });
}

const stamp = Date.now();
const email = `smoke-${stamp}@krikbuzz.dev`;

const health = await json('/api/health');
check('health', health.status === 200 && health.body?.status === 'ok', JSON.stringify(health.body));

const signup = await json('/api/auth/signup', {
  method: 'POST',
  body: JSON.stringify({ email, password: 'FanPass123!', name: 'Smoke Fan' }),
});
check('signup', signup.status === 201 && typeof signup.body?.token === 'string' && signup.body?.user?.role === 'fan', JSON.stringify(signup.body));
const fanToken = signup.body?.token;

const dupe = await json('/api/auth/signup', {
  method: 'POST',
  body: JSON.stringify({ email, password: 'FanPass123!', name: 'Smoke Fan' }),
});
check('signup duplicate rejected', dupe.status === 409);

// Admin credentials are never hardcoded: they come from the environment that owns them.
const adminEmail = process.env.ADMIN_EMAIL ?? '';
const adminPassword = process.env.ADMIN_PASSWORD ?? '';
let adminToken = '';
if (adminEmail && adminPassword) {
  const login = await json('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: adminEmail, password: adminPassword }),
  });
  check('admin login', login.status === 200 && login.body?.user?.role === 'admin', JSON.stringify(login.body));
  adminToken = login.body?.token ?? '';
} else {
  console.log('SKIP admin login (set ADMIN_EMAIL and ADMIN_PASSWORD to test admin routes)');
}

const badLogin = await json('/api/auth/login', {
  method: 'POST',
  body: JSON.stringify({ email: 'admin@krikbuzz.dev', password: 'wrong-password' }),
});
check('bad login 401', badLogin.status === 401);

const noAuth = await json('/api/matches/demo/simulate', { method: 'POST', body: '{}' });
check('simulate without auth 401', noAuth.status === 401);

const fanSimulate = await json('/api/matches/demo/simulate', {
  method: 'POST',
  body: '{}',
  headers: { authorization: `Bearer ${fanToken}` },
});
check('simulate as fan 403', fanSimulate.status === 403, JSON.stringify(fanSimulate.body));

const matches = await json('/api/matches');
check('matches list', matches.status === 200 && Array.isArray(matches.body?.matches) && matches.body.matches.some((m) => m.id === 'demo'));

let balls = await json('/api/matches/demo/balls?since=0');
for (let i = 0; i < 20 && !(balls.body?.balls?.length > 0); i += 1) {
  await new Promise((r) => setTimeout(r, 400));
  balls = await json('/api/matches/demo/balls?since=0');
}
check('balls since=0', balls.status === 200 && Array.isArray(balls.body?.balls) && balls.body.balls.length > 0);
const seqs = balls.body.balls.map((b) => b.seq);
check('balls sequenced ascending', seqs.every((s, i) => i === 0 || s > seqs[i - 1]), JSON.stringify(seqs.slice(-5)));
const newest = await json('/api/matches/demo/balls?tail=1');
const latest = newest.body?.balls?.[0]?.seq ?? seqs[seqs.length - 1] ?? 0;

const recent = await json(`/api/matches/demo/balls?since=${latest}`);
// A ball may land between the two calls, so anything returned must simply be newer than `latest`.
check('balls since=latest returns only newer balls', recent.status === 200 && recent.body.balls.every((ball) => ball.seq > latest));

// Reconnect replay: exactly the balls after `since`, in order, then live.
const sincePoint = Math.max(0, latest - 3);
const expected = (await json(`/api/matches/demo/balls?since=${sincePoint}&limit=500`)).body.balls.map((b) => b.seq);
const replay = await openSocket(sincePoint);
const replayed = replay.messages.filter((m) => m.type === 'ball').map((m) => m.seq);
check('ws hello', replay.messages.some((m) => m.type === 'hello'));
const replayPrefix = expected.slice(0, replayed.length);
check(
  'ws replay matches REST in order',
  replayed.length > 0 && JSON.stringify(replayed) === JSON.stringify(replayPrefix),
  `replayed=${replayed.length} expected=${expected.length}`,
);
check('ws state after replay', replay.messages.some((m) => m.type === 'state'));

const liveBall = await new Promise((resolve) => {
  const timer = setTimeout(() => resolve(null), 5000);
  replay.ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.type === 'ball' && msg.seq > latest) {
      clearTimeout(timer);
      resolve(msg);
    }
  });
});
check('ws live ball within 5s', Boolean(liveBall) && liveBall.type === 'ball' && typeof liveBall.seq === 'number');

// Fan-out: 50 clients, one ball, every client within 1 second.
const baseline = (await json('/api/matches/demo/balls?since=0')).body.balls.at(-1)?.seq ?? 0;
const clients = await Promise.all(Array.from({ length: 50 }, () => openSocket(baseline)));
const receivedAt = new Array(50).fill(null);
const order = clients.map(() => []);
clients.forEach((client, index) => {
  client.ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.type === 'ball' && msg.seq > baseline) {
      order[index].push(msg.seq);
      if (receivedAt[index] === null) receivedAt[index] = Date.now();
    }
  });
});
const sentAt = Date.now();
await json('/api/matches/demo/simulate', { method: 'POST', body: JSON.stringify({ count: 1 }), headers: { authorization: `Bearer ${adminToken}` } });
await new Promise((r) => setTimeout(r, 1500));
const latencies = receivedAt.filter((value) => value !== null).map((value) => value - sentAt);
const gotAll = latencies.length === 50;
const maxLatency = gotAll ? Math.max(...latencies) : -1;
check('50 clients all got the ball', gotAll, `got=${latencies.length}/50`);
check('fan-out within 1s', gotAll && maxLatency < 1000, `max=${maxLatency}ms`);
check('per-client ball order increasing', order.every((seqs) => seqs.every((seq, i) => i === 0 || seq > seqs[i - 1])));
clients.forEach((client) => client.ws.close());

// A fan who drops and reconnects catches up without gaps.
const beforeDrop = (await json('/api/matches/demo/balls?since=0')).body.balls.at(-1)?.seq ?? 0;
replay.ws.close();
await new Promise((r) => setTimeout(r, 3000));
const afterDrop = (await json('/api/matches/demo/balls?since=0')).body.balls.at(-1)?.seq ?? 0;
const reconnect = await openSocket(beforeDrop);
const caughtUp = reconnect.messages.filter((m) => m.type === 'ball').map((m) => m.seq);
const missing = [];
for (let seq = beforeDrop + 1; seq <= afterDrop; seq += 1) if (!caughtUp.includes(seq)) missing.push(seq);
check('reconnect replays every missed ball in order', missing.length === 0 && caughtUp.every((seq, i) => i === 0 || seq > caughtUp[i - 1]), `missing=${JSON.stringify(missing)} got=${caughtUp.length}`);
reconnect.ws.close();

const state = await json('/api/matches/demo');
check('match state', state.status === 200 && typeof state.body?.match?.runs === 'number');
const matchState = state.body.match;

async function predict(bucket) {
  // Between innings the open over is briefly null; wait for the next one rather than failing.
  let state = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const now = await json('/api/matches/demo');
    state = now.body.match;
    if (state.openOver !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return json('/api/matches/demo/predictions', {
    method: 'POST',
    body: JSON.stringify({ innings: state.innings, over: state.openOver, bucket }),
    headers: { authorization: `Bearer ${fanToken}` },
  });
}
let prediction = await predict('6-10');
if (prediction.status === 409 && prediction.body?.error === 'locked') prediction = await predict('6-10');
check('prediction accepted', prediction.status === 201, JSON.stringify(prediction.body));

let duplicate = await predict('0-5');
if (duplicate.status === 409 && duplicate.body?.error === 'locked') duplicate = await predict('0-5');
check('one prediction per over', duplicate.status === 409, JSON.stringify(duplicate.body));

const locked = await json('/api/matches/demo/predictions', {
  method: 'POST',
  body: JSON.stringify({ innings: matchState.innings, over: (matchState.openOver ?? 1) + 3, bucket: '0-5' }),
  headers: { authorization: `Bearer ${fanToken}` },
});
check('prediction for a locked over rejected', locked.status === 409, JSON.stringify(locked.body));

const badBucket = await json('/api/matches/demo/predictions', {
  method: 'POST',
  body: JSON.stringify({ innings: matchState.innings, over: matchState.openOver, bucket: '12-15' }),
  headers: { authorization: `Bearer ${fanToken}` },
});
check('bad bucket 400', badBucket.status === 400);

let chatOk = 0;
let rateLimited = false;
for (let i = 0; i < 6; i += 1) {
  const res = await json('/api/matches/demo/chat', {
    method: 'POST',
    body: JSON.stringify({ text: `Smoke message ${i} from the contract test` }),
    headers: { authorization: `Bearer ${fanToken}` },
  });
  if (res.status === 201) chatOk += 1;
  if (res.status === 429) rateLimited = true;
}
check('chat 5 per 10s', chatOk === 5 && rateLimited, `ok=${chatOk} limited=${rateLimited}`);

if (adminToken) {
  const abuse = await json('/api/matches/demo/chat', {
    method: 'POST',
    body: JSON.stringify({ text: 'you are a stupid idiot and a loser' }),
    headers: { authorization: `Bearer ${adminToken}` },
  });
  check('moderation blocks abuse with 422', abuse.status === 422, JSON.stringify(abuse.body));
}

const ask = await json('/api/matches/demo/ask', {
  method: 'POST',
  body: JSON.stringify({ question: 'Who is the top scorer?' }),
});
check('ask answers', ask.status === 200 && typeof ask.body?.answer === 'string' && ask.body.answer.length > 10, JSON.stringify(ask.body));

const askRefuse = await json('/api/matches/demo/ask', {
  method: 'POST',
  body: JSON.stringify({ question: 'What did the stadium announcer eat for breakfast in 1998?' }),
});
check('ask refuses outside data', askRefuse.status === 200 && /can only answer/i.test(askRefuse.body?.answer ?? ''), JSON.stringify(askRefuse.body));

if (adminToken) {
  const simulate = await json('/api/matches/demo/simulate', {
    method: 'POST',
    body: JSON.stringify({ count: 2 }),
    headers: { authorization: `Bearer ${adminToken}` },
  });
  check('admin simulate', simulate.status === 200 && simulate.body?.simulated >= 1, JSON.stringify(simulate.body?.simulated));
}

const leaderboard = await json('/api/matches/demo/leaderboard');
check('leaderboard', leaderboard.status === 200 && Array.isArray(leaderboard.body?.leaderboard));

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
