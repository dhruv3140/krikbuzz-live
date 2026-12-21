export interface User {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

export interface MatchState {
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

export interface Ball {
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

export interface LeaderboardRow {
  userId: string;
  name: string;
  points: number;
  predictions: number;
  exact: number;
}

export interface ChatMessage {
  id: string;
  name: string;
  text: string;
  userId: string | null;
  ts: string;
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
  recent: Ball[];
}

export interface Prediction {
  innings: number;
  over: number;
  bucket: string;
  points: number | null;
}

const TOKEN_KEY = 'krikbuzz.token';
const USER_KEY = 'krikbuzz.user';

export class ApiError extends Error {
  status: number;
  body: Record<string, unknown>;

  constructor(status: number, body: Record<string, unknown>) {
    super(String(body?.message ?? body?.error ?? `Request failed (${status})`));
    this.status = status;
    this.body = body;
  }
}

export function loadSession(): { token: string; user: User } | null {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const user = localStorage.getItem(USER_KEY);
    if (!token || !user) return null;
    return { token, user: JSON.parse(user) as User };
  } catch {
    return null;
  }
}

export function saveSession(token: string, user: User): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export async function api<T>(path: string, init: RequestInit = {}, token?: string | null): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  if (init.body) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(path, { ...init, headers });
  let body: Record<string, unknown> = {};
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  if (!response.ok) throw new ApiError(response.status, body);
  return body as T;
}
