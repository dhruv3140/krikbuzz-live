import { query, withTransaction } from './db.js';
import { config } from './config.js';
import {
  applyBall,
  ballInOverOf,
  bucketOf,
  chaseComplete,
  inningsComplete,
  isLegalDelivery,
  openOver,
  overOf,
  oversString,
  pointsFor,
  runRate,
  type Bucket,
  type ExtraType,
} from './domain.js';
import { squadFor } from './teams.js';

export interface MatchRow {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  status: string;
  innings: number;
  innings_of: number;
  batting_team: string;
  bowling_team: string;
  runs: number;
  wickets: number;
  legal_balls: number;
  target: number | null;
  overs_limit: number;
  striker_index: number;
  non_striker_index: number;
  next_batter_index: number;
  bowler_index: number;
  updated_at: string;
}

export interface BallRow {
  seq: number;
  match_id: string;
  innings: number;
  innings_of: number;
  over_no: number;
  ball_in_over: number;
  batter: string;
  bowler: string;
  runs: number;
  bat_runs: number;
  extras: number;
  extra_type: string | null;
  is_wicket: boolean;
  wicket_type: string | null;
  is_legal: boolean;
  score_runs: number;
  score_wickets: number;
  score_legal_balls: number;
  commentary: string | null;
  created_at: string;
}

export interface PublicState {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: string;
  innings: number;
  inningsOf: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number;
  target: number | null;
  oversLimit: number;
  over: number;
  ballInOver: number;
  openOver: number | null;
  updatedAt: string;
}

export interface BallEvent {
  type: 'ball';
  matchId: string;
  seq: number;
  innings: number;
  inningsOf: number;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runs: number;
  batRuns: number;
  extras: number;
  extraType: string | null;
  wicket: boolean;
  wicketType: string | null;
  legal: boolean;
  score: { runs: number; wickets: number; overs: string; runRate: number };
  commentary: string | null;
  ts: string;
}

export interface OverEvent {
  type: 'over';
  matchId: string;
  innings: number;
  over: number;
  runs: number;
  wickets: number;
  bucket: Bucket;
  settled: number;
}

export interface StateEvent {
  type: 'state';
  reason: 'innings_break' | 'result' | 'new_match' | 'tick';
  matchId: string;
  state: PublicState;
}

export type Outbound = BallEvent | OverEvent | StateEvent;

export const DEMO_MATCH_ID = 'demo';
const DEMO = { id: DEMO_MATCH_ID, title: 'Krikbuzz Demo · T5 Blast', teamA: 'India', teamB: 'Australia' };

export async function ensureDemoMatch(): Promise<void> {
  await query(
    `INSERT INTO matches (id, title, team_a, team_b, status, innings, innings_of, batting_team, bowling_team, overs_limit)
     VALUES ($1, $2, $3, $4, 'live', 1, 1, $3, $4, $5)
     ON CONFLICT (id) DO NOTHING`,
    [DEMO.id, DEMO.title, DEMO.teamA, DEMO.teamB, config.oversPerInnings],
  );
}

export async function getMatchRow(matchId: string): Promise<MatchRow | null> {
  const result = await query<MatchRow>('SELECT * FROM matches WHERE id = $1', [matchId]);
  return result.rows[0] ?? null;
}

export function toPublicState(row: MatchRow): PublicState {
  return {
    id: row.id,
    title: row.title,
    teamA: row.team_a,
    teamB: row.team_b,
    status: row.status,
    innings: row.innings,
    inningsOf: row.innings_of,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    runs: row.runs,
    wickets: row.wickets,
    overs: oversString(row.legal_balls),
    legalBalls: row.legal_balls,
    runRate: runRate(row.runs, row.legal_balls),
    target: row.target,
    oversLimit: row.overs_limit,
    over: overOf(row.legal_balls),
    ballInOver: ballInOverOf(row.legal_balls),
    openOver: row.status === 'live' ? openOver(row.legal_balls, row.overs_limit) : null,
    updatedAt: row.updated_at,
  };
}

export async function getState(matchId: string): Promise<PublicState | null> {
  const row = await getMatchRow(matchId);
  return row ? toPublicState(row) : null;
}

export function toBallEvent(row: BallRow): BallEvent {
  return {
    type: 'ball',
    matchId: row.match_id,
    seq: Number(row.seq),
    innings: row.innings,
    inningsOf: row.innings_of,
    over: row.over_no,
    ballInOver: row.ball_in_over,
    batter: row.batter,
    bowler: row.bowler,
    runs: row.runs,
    batRuns: row.bat_runs,
    extras: row.extras,
    extraType: row.extra_type,
    wicket: row.is_wicket,
    wicketType: row.wicket_type,
    legal: row.is_legal,
    score: {
      runs: row.score_runs,
      wickets: row.score_wickets,
      overs: oversString(row.score_legal_balls),
      runRate: runRate(row.score_runs, row.score_legal_balls),
    },
    commentary: row.commentary,
    ts: new Date(row.created_at).toISOString(),
  };
}

export interface DeliveryOutcome {
  batRuns: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: string | null;
}

// One writer at a time: the simulator and admin simulate calls both append through here.
let appendQueue: Promise<unknown> = Promise.resolve();

export function appendDelivery(matchId: string, outcome: DeliveryOutcome): Promise<Outbound[]> {
  const run = appendQueue.then(
    () => doAppendDelivery(matchId, outcome),
    () => doAppendDelivery(matchId, outcome),
  );
  appendQueue = run.catch(() => undefined);
  return run;
}

async function doAppendDelivery(matchId: string, outcome: DeliveryOutcome): Promise<Outbound[]> {
  const events: Outbound[] = [];
  await withTransaction(async (client) => {
    const matchResult = await client.query<MatchRow>('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
    const match = matchResult.rows[0];
    if (!match) throw Object.assign(new Error('match not found'), { status: 404 });
    if (match.status !== 'live') throw Object.assign(new Error('match is not live'), { status: 409 });

    const seqResult = await client.query<{ seq: number }>(
      'SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM balls WHERE match_id = $1',
      [matchId],
    );
    const seq = Number(seqResult.rows[0].seq);

    const legal = isLegalDelivery(outcome.extraType);
    const overNo = overOf(match.legal_balls);
    const ballInOver = ballInOverOf(match.legal_balls);
    const battingSquad = squadFor(match.batting_team);
    const bowlingSquad = squadFor(match.bowling_team);
    const batter = battingSquad[match.striker_index % battingSquad.length];
    // Bowlers come from the back half of the squad (positions 6-11), never the opening batters.
    const attack = bowlingSquad.slice(-5);
    const bowler = attack[match.bowler_index % attack.length];

    const next = applyBall(
      {
        runs: match.runs,
        wickets: match.wickets,
        legalBalls: match.legal_balls,
        innings: match.innings,
        inningsOf: match.innings_of,
        overNo,
        ballInOver,
      },
      outcome,
    );

    const inserted = await client.query<BallRow>(
      `INSERT INTO balls (match_id, seq, innings, innings_of, over_no, ball_in_over, batter, bowler,
        runs, bat_runs, extras, extra_type, is_wicket, wicket_type, is_legal,
        score_runs, score_wickets, score_legal_balls)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       RETURNING *`,
      [
        matchId, seq, match.innings, match.innings_of, overNo, ballInOver, batter, bowler,
        outcome.batRuns + outcome.extras, outcome.batRuns, outcome.extras, outcome.extraType,
        outcome.isWicket, outcome.wicketType, legal,
        next.runs, next.wickets, next.legalBalls,
      ],
    );

    // Batting order bookkeeping: new batter on a wicket, strike rotates on odd runs and at over's end.
    let striker = match.striker_index;
    let nonStriker = match.non_striker_index;
    let nextBatter = match.next_batter_index;
    let bowlerIndex = match.bowler_index;

    if (outcome.isWicket) {
      striker = nextBatter % battingSquad.length;
      nextBatter = (nextBatter + 1) % battingSquad.length;
    } else if (outcome.batRuns % 2 === 1) {
      const tmp = striker;
      striker = nonStriker;
      nonStriker = tmp;
    }
    if (legal && next.legalBalls % 6 === 0) {
      const tmp = striker;
      striker = nonStriker;
      nonStriker = tmp;
      bowlerIndex = (bowlerIndex + 1) % 5;
    }

    await client.query(
      `UPDATE matches SET runs = $2, wickets = $3, legal_balls = $4, striker_index = $5,
         non_striker_index = $6, next_batter_index = $7, bowler_index = $8, updated_at = now()
       WHERE id = $1`,
      [matchId, next.runs, next.wickets, next.legalBalls, striker, nonStriker, nextBatter, bowlerIndex],
    );

    events.push(toBallEvent(inserted.rows[0]));

    if (legal && next.legalBalls % 6 === 0) {
      const overStats = await client.query<{ runs: number; wickets: number; legal_balls: number }>(
        `SELECT COALESCE(SUM(runs),0)::int AS runs,
                COALESCE(SUM(CASE WHEN is_wicket THEN 1 ELSE 0 END),0)::int AS wickets,
                COALESCE(SUM(CASE WHEN is_legal THEN 1 ELSE 0 END),0)::int AS legal_balls
         FROM balls WHERE match_id = $1 AND innings = $2 AND over_no = $3`,
        [matchId, match.innings, overNo],
      );
      const stats = overStats.rows[0];
      const bucket = bucketOf(stats.runs);
      await client.query(
        `INSERT INTO overs (match_id, innings, over_no, runs, wickets, legal_balls, bucket)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (match_id, innings, over_no) DO NOTHING`,
        [matchId, match.innings, overNo, stats.runs, stats.wickets, stats.legal_balls, bucket],
      );
      const predictions = await client.query<{ id: string; bucket: Bucket }>(
        'SELECT id, bucket FROM predictions WHERE match_id = $1 AND innings = $2 AND over_no = $3 AND points IS NULL',
        [matchId, match.innings, overNo],
      );
      for (const prediction of predictions.rows) {
        await client.query('UPDATE predictions SET points = $2 WHERE id = $1', [
          prediction.id,
          pointsFor(prediction.bucket, bucket),
        ]);
      }
      events.push({
        type: 'over',
        matchId,
        innings: match.innings,
        over: overNo,
        runs: stats.runs,
        wickets: stats.wickets,
        bucket,
        settled: predictions.rows.length,
      });
    }

    // Innings and match transitions.
    const inningsDone =
      inningsComplete(next.wickets, next.legalBalls, match.overs_limit) ||
      chaseComplete(next.runs, match.target);

    if (inningsDone) {
      if (match.innings_of === 1) {
        const firstInningsRuns = next.runs;
        const newBatting = match.bowling_team;
        const newBowling = match.batting_team;
        await client.query(
          `UPDATE matches SET innings = innings + 1, innings_of = 2, batting_team = $2, bowling_team = $3,
             runs = 0, wickets = 0, legal_balls = 0, target = $4, striker_index = 0, non_striker_index = 1,
             next_batter_index = 2, bowler_index = 0, updated_at = now()
           WHERE id = $1`,
          [matchId, newBatting, newBowling, firstInningsRuns + 1],
        );
        const refreshed = await getMatchRow(matchId);
        if (refreshed) events.push({ type: 'state', reason: 'innings_break', matchId, state: toPublicState(refreshed) });
      } else {
        await client.query("UPDATE matches SET status = 'complete', updated_at = now() WHERE id = $1", [matchId]);
        const refreshed = await getMatchRow(matchId);
        if (refreshed) events.push({ type: 'state', reason: 'result', matchId, state: toPublicState(refreshed) });
      }
    }
  });
  return events;
}

export async function resetMatch(matchId: string): Promise<PublicState | null> {
  await query(
    `UPDATE matches SET status = 'live', innings = innings + 1, innings_of = 1, batting_team = team_a,
       bowling_team = team_b, runs = 0, wickets = 0, legal_balls = 0, target = NULL,
       striker_index = 0, non_striker_index = 1, next_batter_index = 2, bowler_index = 0, updated_at = now()
     WHERE id = $1`,
    [matchId],
  );
  return getState(matchId);
}

export async function getBalls(matchId: string, since: number, limit = 500): Promise<BallRow[]> {
  const result = await query<BallRow>(
    'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3',
    [matchId, since, limit],
  );
  return result.rows;
}

export async function getRecentBalls(matchId: string, limit = 12): Promise<BallRow[]> {
  const result = await query<BallRow>(
    'SELECT * FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT $2',
    [matchId, limit],
  );
  return result.rows.reverse();
}

export async function setCommentary(matchId: string, seq: number, commentary: string): Promise<void> {
  await query('UPDATE balls SET commentary = $3 WHERE match_id = $1 AND seq = $2', [matchId, seq, commentary]);
}

export interface LeaderboardRow {
  userId: string;
  name: string;
  points: number;
  predictions: number;
  exact: number;
  lastPredictionAt: string | null;
}

export async function getLeaderboard(matchId: string, limit = 50): Promise<LeaderboardRow[]> {
  const result = await query<{
    user_id: string;
    name: string;
    points: number;
    predictions: number;
    exact: number;
    last_prediction_at: string | null;
  }>(
    `SELECT p.user_id, u.name,
            COALESCE(SUM(p.points), 0)::int AS points,
            COUNT(p.id)::int AS predictions,
            COALESCE(SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END), 0)::int AS exact,
            MAX(p.created_at) AS last_prediction_at
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY p.user_id, u.name
     ORDER BY points DESC, exact DESC, last_prediction_at ASC
     LIMIT $2`,
    [matchId, limit],
  );
  return result.rows.map((row) => ({
    userId: row.user_id,
    name: row.name,
    points: row.points,
    predictions: row.predictions,
    exact: row.exact,
    lastPredictionAt: row.last_prediction_at,
  }));
}

export interface ScorecardBatter {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  howOut: string | null;
}

export interface ScorecardBowler {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
}

export interface Scorecard {
  innings: number;
  inningsOf: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  target: number | null;
  batters: ScorecardBatter[];
  bowlers: ScorecardBowler[];
  recent: BallEvent[];
}

export async function getScorecard(matchId: string): Promise<Scorecard | null> {
  const row = await getMatchRow(matchId);
  if (!row) return null;
  const balls = await query<BallRow>(
    'SELECT * FROM balls WHERE match_id = $1 AND innings = $2 ORDER BY seq ASC',
    [matchId, row.innings],
  );

  const batters = new Map<string, ScorecardBatter>();
  const bowlers = new Map<string, ScorecardBowler>();
  for (const ball of balls.rows) {
    const batter = batters.get(ball.batter) ?? {
      name: ball.batter, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, howOut: null,
    };
    batter.runs += ball.bat_runs;
    if (ball.is_legal) batter.balls += 1;
    if (ball.bat_runs === 4) batter.fours += 1;
    if (ball.bat_runs === 6) batter.sixes += 1;
    if (ball.is_wicket) {
      batter.out = true;
      batter.howOut = ball.wicket_type ?? 'out';
    }
    batters.set(ball.batter, batter);

    const bowler = bowlers.get(ball.bowler) ?? {
      name: ball.bowler, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0,
    };
    if (ball.is_legal) bowler.legalBalls += 1;
    bowler.runs += ball.bat_runs + ball.extras;
    if (ball.is_wicket) bowler.wickets += 1;
    bowler.overs = oversString(bowler.legalBalls);
    bowlers.set(ball.bowler, bowler);
  }

  const recent = await query<BallRow>(
    'SELECT * FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 8',
    [matchId],
  );

  return {
    innings: row.innings,
    inningsOf: row.innings_of,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    runs: row.runs,
    wickets: row.wickets,
    overs: oversString(row.legal_balls),
    runRate: runRate(row.runs, row.legal_balls),
    target: row.target,
    batters: [...batters.values()].sort((a, b) => b.runs - a.runs),
    bowlers: [...bowlers.values()],
    recent: recent.rows.reverse().map(toBallEvent),
  };
}

export interface MatchFacts {
  text: string;
  state: PublicState;
  card: Scorecard;
  topScorer: ScorecardBatter | null;
  topBowler: ScorecardBowler | null;
  leaderboard: LeaderboardRow[];
}

/** The single source of truth handed to the LLM: every number it may use comes from here. */
export async function buildFacts(matchId: string): Promise<MatchFacts | null> {
  const state = await getState(matchId);
  const card = await getScorecard(matchId);
  const leaderboard = await getLeaderboard(matchId, 5);
  if (!state || !card) return null;

  const topScorer = card.batters[0] ?? null;
  const topBowler = [...card.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] ?? null;
  const recent = card.recent.slice(-6).map((ball) => {
    const extra = ball.extraType ? ` (${ball.extraType})` : '';
    return `over ${ball.over}.${ball.ballInOver} ${ball.bowler} to ${ball.batter}: ${ball.runs} run${ball.runs === 1 ? '' : 's'}${extra}${ball.wicket ? ', WICKET' : ''}`;
  });

  const lines = [
    `MATCH: ${state.title} (id ${state.id}). Teams: ${state.teamA} vs ${state.teamB}. Status: ${state.status}.`,
    `CURRENT INNINGS: ${state.battingTeam} batting, innings ${state.inningsOf} of 2 (innings id ${state.innings}).`,
    `SCORE: ${state.runs}/${state.wickets} after ${state.overs} overs. Run rate ${state.runRate}. Overs limit ${state.oversLimit}.`,
    state.target ? `TARGET: ${state.target} to win.` : 'TARGET: not set yet (first innings).',
    topScorer
      ? `TOP SCORER: ${topScorer.name} with ${topScorer.runs} runs off ${topScorer.balls} balls, ${topScorer.fours} fours, ${topScorer.sixes} sixes.`
      : 'TOP SCORER: nobody has scored yet.',
    topBowler
      ? `TOP BOWLER: ${topBowler.name} with ${topBowler.wickets} wicket(s), ${topBowler.runs} runs conceded in ${topBowler.overs} overs.`
      : 'TOP BOWLER: nobody has bowled yet.',
    `PREDICTIONS: the open over for predictions is over ${state.openOver ?? 'none'}.`,
    leaderboard.length
      ? `LEADERBOARD: ${leaderboard.map((row, index) => `${index + 1}. ${row.name} ${row.points} points from ${row.predictions} prediction(s)`).join('; ')}.`
      : 'LEADERBOARD: nobody has predicted yet.',
    `LAST BALLS: ${recent.length ? recent.join(' | ') : 'no balls bowled yet'}.`,
  ];

  return { text: lines.join('\n'), state, card, topScorer, topBowler, leaderboard };
}
