import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { getBalls, getLeaderboard, getState, toBallEvent } from './matchService.js';
import { replay as replayFromCache } from './ballCache.js';

interface Client {
  ws: WebSocket;
  matchId: string;
  lastSeq: number;
  replaying: boolean;
  buffer: string[];
  alive: boolean;
}

const rooms = new Map<string, Set<Client>>();

export function roomSize(matchId: string): number {
  return rooms.get(matchId)?.size ?? 0;
}

function room(matchId: string): Set<Client> {
  let set = rooms.get(matchId);
  if (!set) {
    set = new Set<Client>();
    rooms.set(matchId, set);
  }
  return set;
}

function send(client: Client, payload: string): void {
  if (client.ws.readyState === WebSocket.OPEN) client.ws.send(payload);
}

export function broadcast(matchId: string, message: unknown): void {
  const payload = JSON.stringify(message);
  for (const client of room(matchId)) {
    if (client.replaying) client.buffer.push(payload);
    else send(client, payload);
  }
}

export function attachRealtime(server: Server): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', async (ws: WebSocket, req) => {
    const url = new URL(req.url ?? '/ws', 'http://localhost');
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = url.searchParams.get('since');
    const since = sinceParam !== null && sinceParam !== '' && Number.isFinite(Number(sinceParam))
      ? Math.max(0, Math.floor(Number(sinceParam)))
      : null;

    const client: Client = {
      ws,
      matchId,
      lastSeq: since ?? 0,
      replaying: since !== null,
      buffer: [],
      alive: true,
    };
    room(matchId).add(client);

    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('message', (raw) => {
      try {
        const message = JSON.parse(String(raw));
        if (message?.type === 'ping') send(client, JSON.stringify({ type: 'pong', ts: Date.now() }));
      } catch {
        /* ignore malformed frames */
      }
    });
    ws.on('close', () => {
      room(matchId).delete(client);
    });
    ws.on('error', () => {
      room(matchId).delete(client);
    });

    send(client, JSON.stringify({ type: 'hello', matchId, since, serverTime: new Date().toISOString() }));

    // Replay everything the fan missed, in order, before any live ball reaches them.
    try {
      if (since !== null) {
        // The recent-ball ring answers instantly; Postgres only for anything older than it.
        const cached = replayFromCache(matchId, since);
        const missed = cached ?? (await getBalls(matchId, since, 200)).map(toBallEvent);
        for (const event of missed) {
          send(client, JSON.stringify(event));
          client.lastSeq = event.seq;
        }
      }
      const state = await getState(matchId);
      if (state) send(client, JSON.stringify({ type: 'state', reason: 'tick', matchId, state }));
      const leaderboard = await getLeaderboard(matchId, 10);
      send(client, JSON.stringify({ type: 'leaderboard', matchId, rows: leaderboard }));
    } catch (err) {
      console.error('[ws] replay failed', (err as Error).message);
    }

    client.replaying = false;
    for (const payload of client.buffer) {
      try {
        const parsed = JSON.parse(payload);
        if (parsed?.type === 'ball' && typeof parsed.seq === 'number' && parsed.seq <= client.lastSeq) continue;
      } catch {
        /* fall through and send */
      }
      send(client, payload);
    }
    client.buffer = [];
  });

  const heartbeat = setInterval(() => {
    for (const set of rooms.values()) {
      for (const client of set) {
        if (!client.alive) {
          client.ws.terminate();
          set.delete(client);
          continue;
        }
        client.alive = false;
        try {
          client.ws.ping();
        } catch {
          /* ignore */
        }
      }
    }
  }, 30_000);
  heartbeat.unref?.();

  return wss;
}
