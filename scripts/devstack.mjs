// Local dev stack: PGlite (Postgres in WASM) on 5433, the API server on 8080, then smoke tests.
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const PORT = Number(process.env.PORT ?? 8099);
const DB_PORT = Number(process.env.DB_PORT ?? 5433);

const dataDir = process.env.PGDATA_DIR ?? `/tmp/pglite-data-${Date.now()}`;
const db = await PGlite.create({ dataDir });
console.log('[devstack] data dir', dataDir);
const socketServer = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1' });
await socketServer.start();
console.log('[devstack] pglite on', DB_PORT);

const server = spawn('npx', ['tsx', 'server/src/index.ts'], {
  env: {
    ...process.env,
    PORT: String(PORT),
    DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`,
    DB_POOL_MAX: '1',
    BALL_INTERVAL_MS: process.env.BALL_INTERVAL_MS ?? '1200',
    JWT_SECRET: 'local-dev-secret',
    LLM_PROVIDER: process.env.LLM_PROVIDER ?? 'none',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (d) => process.stdout.write(`[server] ${d}`));
server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));

let ready = false;
for (let i = 0; i < 60; i += 1) {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/health`);
    if (res.ok) { ready = true; break; }
  } catch { /* not up yet */ }
  await sleep(500);
}
if (!ready) {
  console.error('[devstack] server did not become healthy');
  server.kill('SIGKILL');
  await socketServer.stop();
  process.exit(1);
}
console.log('[devstack] server healthy');

if (process.argv.includes('--keep')) {
  console.log('[devstack] keeping stack alive; run tests separately');
  await sleep(10 * 60 * 1000);
} else {
  const test = spawn('node', ['scripts/smoke.mjs'], {
    env: { ...process.env, BASE: `http://127.0.0.1:${PORT}` },
    stdio: 'inherit',
  });
  const code = await new Promise((resolve) => test.on('exit', resolve));
  server.kill('SIGKILL');
  await socketServer.stop();
  await db.close();
  process.exit(code ?? 0);
}
