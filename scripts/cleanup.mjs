import pg from 'pg';
const url = process.env.DATABASE_URL;
const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();
const del = await c.query("DELETE FROM chat_messages WHERE text ILIKE 'Smoke message%' OR text ILIKE '%contract test%'");
const users = await c.query("DELETE FROM users WHERE email LIKE 'smoke-%@krikbuzz.dev'");
const asks = await c.query("DELETE FROM ask_logs WHERE question ILIKE '%breakfast%'");
console.log('chat removed', del.rowCount, 'users removed', users.rowCount, 'ask logs removed', asks.rowCount);
await c.end();
