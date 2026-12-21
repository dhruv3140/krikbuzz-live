import type { MatchState, Scorecard } from '../api';

interface Props {
  match: MatchState;
  scorecard: Scorecard | null;
}

export default function Scoreboard({ match, scorecard }: Props) {
  const chasing = match.target !== null;
  const runsNeeded = chasing ? Math.max(0, (match.target ?? 0) - match.runs) : 0;
  const ballsLeft = Math.max(0, match.oversLimit * 6 - match.legalBalls);
  const outBatters = scorecard?.batters.filter((batter) => !batter.out).slice(0, 2) ?? [];

  return (
    <section className="card scoreboard" aria-label="Live scoreboard">
      <div className="scoreboard__top">
        <span className={`live-dot ${match.status === 'live' ? 'live-dot--on' : ''}`} aria-hidden="true" />
        <span className="scoreboard__status">{match.status === 'live' ? 'LIVE' : 'RESULT'}</span>
        <span className="muted small">Innings {match.inningsOf} of 2 · {match.title}</span>
      </div>

      <div className="scoreboard__main">
        <div className="scoreboard__scoreblock">
          <p className="scoreboard__team">
            {match.battingTeam} <span className="muted">v {match.bowlingTeam}</span>
          </p>
          <p className="scoreboard__score" aria-live="polite">
            {match.runs}
            <span className="scoreboard__wickets">/{match.wickets}</span>
          </p>
        </div>
        <dl className="scoreboard__stats">
          <div>
            <dt>Overs</dt>
            <dd>
              {match.overs}
              <span className="muted">/{match.oversLimit}</span>
            </dd>
          </div>
          <div>
            <dt>Run rate</dt>
            <dd>{match.runRate.toFixed(2)}</dd>
          </div>
          <div>
            <dt>Target</dt>
            <dd>{match.target ?? '—'}</dd>
          </div>
        </dl>
      </div>

      {chasing && match.status === 'live' ? (
        <p className="scoreboard__chase">
          Need <strong>{runsNeeded}</strong> from <strong>{ballsLeft}</strong> balls
        </p>
      ) : (
        <p className="scoreboard__chase muted">
          {match.status === 'live' ? 'First innings · setting a target' : 'Match finished · the next one starts shortly'}
        </p>
      )}

      {outBatters.length > 0 && (
        <ul className="batters" aria-label="Batters at the crease">
          {outBatters.map((batter) => (
            <li key={batter.name}>
              <span>{batter.name}</span>
              <span className="muted">
                {batter.runs} ({batter.balls})
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
