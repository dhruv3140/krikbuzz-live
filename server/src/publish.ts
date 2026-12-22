import { remember } from './ballCache.js';
import { broadcast } from './hub.js';
import { enqueueCommentary } from './commentaryQueue.js';
import { getLeaderboard, type Outbound } from './matchService.js';

export async function broadcastLeaderboard(matchId: string): Promise<void> {
  const rows = await getLeaderboard(matchId, 10);
  broadcast(matchId, { type: 'leaderboard', matchId, rows });
}

export async function publish(events: Outbound[]): Promise<void> {
  for (const event of events) {
    broadcast(event.matchId, event);
    if (event.type === 'ball') {
      remember(event);
      enqueueCommentary(event);
    }
    if (event.type === 'over') await broadcastLeaderboard(event.matchId);
    if (event.type === 'state' && (event.reason === 'result' || event.reason === 'new_match')) {
      await broadcastLeaderboard(event.matchId);
    }
  }
}
