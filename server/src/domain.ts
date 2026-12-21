// Pure cricket and scoring logic. No IO here: everything in this file is unit tested.

export type Bucket = '0-5' | '6-10' | '11+';
export const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye' | null;

export interface BallFacts {
  innings: number;
  inningsOf: number;
  overNo: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  batRuns: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: string | null;
}

export interface ScoreState {
  runs: number;
  wickets: number;
  legalBalls: number;
  innings: number;
  inningsOf: number;
  overNo: number;
  ballInOver: number;
}

export function isLegalDelivery(extraType: ExtraType): boolean {
  return extraType !== 'wide' && extraType !== 'noball';
}

export function oversString(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function runRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Math.round((runs / (legalBalls / 6)) * 100) / 100;
}

export function overOf(legalBalls: number): number {
  return Math.floor(legalBalls / 6) + 1;
}

export function ballInOverOf(legalBalls: number): number {
  return (legalBalls % 6) + 1;
}

export function applyBall(state: ScoreState, ball: Pick<BallFacts, 'batRuns' | 'extras' | 'extraType' | 'isWicket'>): ScoreState {
  const legal = isLegalDelivery(ball.extraType);
  return {
    ...state,
    runs: state.runs + ball.batRuns + ball.extras,
    wickets: state.wickets + (ball.isWicket ? 1 : 0),
    legalBalls: state.legalBalls + (legal ? 1 : 0),
  };
}

export function bucketOf(runsInOver: number): Bucket {
  if (runsInOver <= 5) return '0-5';
  if (runsInOver <= 10) return '6-10';
  return '11+';
}

export function bucketIndex(bucket: Bucket): number {
  return BUCKETS.indexOf(bucket);
}

/** 10 points for the exact bucket, 3 for a neighbouring bucket, 0 otherwise. */
export function pointsFor(predicted: Bucket, actual: Bucket): number {
  const diff = Math.abs(bucketIndex(predicted) - bucketIndex(actual));
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

/**
 * The over a fan may predict right now.
 * While an over is in progress the next over is open; between overs the over about to
 * start is open. Returns null once the innings is over.
 */
export function openOver(legalBalls: number, oversLimit: number): number | null {
  const current = overOf(legalBalls);
  const next = legalBalls % 6 === 0 ? current : current + 1;
  return next > oversLimit ? null : next;
}

export function inningsComplete(wickets: number, legalBalls: number, oversLimit: number): boolean {
  return wickets >= 10 || legalBalls >= oversLimit * 6;
}

export function chaseComplete(runs: number, target: number | null): boolean {
  return target !== null && runs >= target;
}

export function resultLine(
  teamA: string,
  teamB: string,
  firstInnings: { battingTeam: string; runs: number },
  secondInnings: { battingTeam: string; runs: number; wickets: number },
): string {
  const first = firstInnings.battingTeam;
  const second = secondInnings.battingTeam;
  if (secondInnings.runs > firstInnings.runs) {
    const wicketsLeft = 10 - secondInnings.wickets;
    return `${second} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
  }
  if (secondInnings.runs === firstInnings.runs) return 'Match tied';
  return `${first} won by ${firstInnings.runs - secondInnings.runs} run${firstInnings.runs - secondInnings.runs === 1 ? '' : 's'}`;
}

/** Every number a sentence mentions, so AI output can be checked against the facts we gave it. */
export function numbersIn(text: string): number[] {
  const matches = text.match(/\d+(?:\.\d+)?/g) ?? [];
  return matches.map((m) => Number(m)).filter((n) => Number.isFinite(n));
}

/** True when every number in the answer also appears in the grounding facts. */
export function isGrounded(answer: string, facts: string): boolean {
  const factNumbers = new Set(numbersIn(facts).map((n) => n.toFixed(2)));
  return numbersIn(answer).every((n) => factNumbers.has(n.toFixed(2)));
}
