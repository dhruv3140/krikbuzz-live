import { config } from './config.js';
import { DEMO_MATCH_ID, appendDelivery, getState, resetMatch, type DeliveryOutcome } from './matchService.js';
import { publish } from './publish.js';
import { broadcast } from './hub.js';

let timer: NodeJS.Timeout | null = null;
let ticking = false;

function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

/** One delivery, weighted like a T20-ish over. Only the outcome is random; the service owns the scorecard. */
export function randomOutcome(): DeliveryOutcome {
  const roll = Math.random();
  if (roll < 0.03) return { batRuns: 0, extras: 1, extraType: 'wide', isWicket: false, wicketType: null };
  if (roll < 0.05) return { batRuns: 0, extras: 1, extraType: 'noball', isWicket: false, wicketType: null };
  if (roll < 0.07) return { batRuns: 0, extras: 1, extraType: 'legbye', isWicket: false, wicketType: null };

  const wicketChance = 0.055;
  if (Math.random() < wicketChance) {
    return {
      batRuns: 0,
      extras: 0,
      extraType: null,
      isWicket: true,
      wicketType: pick(['bowled', 'caught', 'lbw', 'run out', 'stumped']),
    };
  }

  const runs = pick([0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 4, 4, 6, 0, 1, 4]);
  return { batRuns: runs, extras: 0, extraType: null, isWicket: false, wicketType: null };
}

async function tick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const state = await getState(DEMO_MATCH_ID);
    if (!state) return;
    if (state.status === 'complete') {
      const fresh = await resetMatch(DEMO_MATCH_ID);
      if (fresh) {
        broadcast(DEMO_MATCH_ID, { type: 'state', reason: 'new_match', matchId: DEMO_MATCH_ID, state: fresh });
      }
      return;
    }
    if (state.status !== 'live') return;
    const events = await appendDelivery(DEMO_MATCH_ID, randomOutcome());
    await publish(events);
    // Start the next match straight away so the demo is never left in a finished state
    // where predictions are closed for more than a moment.
    if (events.some((event) => event.type === 'state' && event.reason === 'result')) {
      const fresh = await resetMatch(DEMO_MATCH_ID);
      if (fresh) {
        broadcast(DEMO_MATCH_ID, { type: 'state', reason: 'new_match', matchId: DEMO_MATCH_ID, state: fresh });
      }
    }
  } catch (err) {
    console.error('[sim]', (err as Error).message);
  } finally {
    ticking = false;
  }
}

export function startSimulator(): void {
  if (!config.simulatorEnabled) {
    console.log('[sim] disabled by config');
    return;
  }
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    void tick();
  }, config.ballIntervalMs);
  console.log(`[sim] demo match live, one ball every ${config.ballIntervalMs}ms`);
}

export function stopSimulator(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
