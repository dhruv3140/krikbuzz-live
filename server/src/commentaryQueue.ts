import { generateCommentary } from './ai.js';
import { broadcast } from './hub.js';
import { setCommentary, type BallEvent } from './matchService.js';

// Commentary never blocks the feed: balls are broadcast first, commentary is a queued follow-up.
const queue: BallEvent[] = [];
let running = false;

export function enqueueCommentary(ball: BallEvent): void {
  queue.push(ball);
  void drain();
}

export function queueLength(): number {
  return queue.length;
}

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const ball = queue.shift();
      if (!ball) break;
      try {
        const text = await generateCommentary(ball);
        await setCommentary(ball.matchId, ball.seq, text);
        broadcast(ball.matchId, { type: 'commentary', matchId: ball.matchId, seq: ball.seq, text });
      } catch (err) {
        console.error('[commentary]', (err as Error).message);
      }
    }
  } finally {
    running = false;
  }
}
