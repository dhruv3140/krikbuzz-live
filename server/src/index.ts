import http from 'node:http';
import { createApp } from './app.js';
import { config } from './config.js';
import { migrate, pool } from './db.js';
import { ensureUser } from './auth.js';
import { DEMO_MATCH_ID, ensureDemoMatch, getBalls, toBallEvent } from './matchService.js';
import { warm } from './ballCache.js';
import { attachRealtime } from './hub.js';
import { startSimulator } from './sim.js';

async function waitForDatabase(attempts = 6): Promise<void> {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await migrate();
      return;
    } catch (err) {
      console.error(`[db] migration attempt ${attempt} failed: ${(err as Error).message}`);
      if (attempt === attempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
  }
}

async function main(): Promise<void> {
  await waitForDatabase();
  await ensureDemoMatch();
  const recent = await getBalls(DEMO_MATCH_ID, 0, 400);
  warm(DEMO_MATCH_ID, recent.map(toBallEvent));
  await ensureUser({ ...config.seedAdmin, role: 'admin' });
  await ensureUser({ ...config.seedFan, role: 'fan' });

  const app = createApp();
  const server = http.createServer(app);
  attachRealtime(server);

  server.listen(config.port, () => {
    console.log(`[krikbuzz] http + ws listening on ${config.port}`);
  });
  startSimulator();

  const shutdown = async () => {
    console.log('[krikbuzz] shutting down');
    server.close();
    await pool.end().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('[krikbuzz] fatal', err);
  process.exit(1);
});
