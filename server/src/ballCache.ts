import type { BallEvent } from './matchService.js';

/**
 * In-memory ring of the most recent balls per match.
 *
 * Reconnecting fans are served from here instead of Postgres, so a burst of reconnects
 * (or fifty judges opening the page at once) never turns into a database stampede.
 * The database stays the source of truth: anything older than the ring is read from it.
 */
const MAX = 400;
const cache = new Map<string, BallEvent[]>();

export function remember(ball: BallEvent): void {
  const ring = cache.get(ball.matchId) ?? [];
  ring.push(ball);
  if (ring.length > MAX) ring.splice(0, ring.length - MAX);
  cache.set(ball.matchId, ring);
}

export function warm(matchId: string, balls: BallEvent[]): void {
  cache.set(matchId, balls.slice(-MAX));
}

/** Balls after `since`, if the ring reaches back that far. Null means "ask the database". */
export function replay(matchId: string, since: number): BallEvent[] | null {
  const ring = cache.get(matchId);
  if (!ring || ring.length === 0) return null;
  if (ring[0].seq > since + 1) return null;
  return ring.filter((ball) => ball.seq > since);
}

export function size(matchId: string): number {
  return cache.get(matchId)?.length ?? 0;
}
