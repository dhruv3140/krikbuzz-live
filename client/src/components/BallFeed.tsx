import type { Ball } from '../api';

interface Props {
  balls: Ball[];
  commentary: Record<number, string>;
}

function chipLabel(ball: Ball): string {
  if (ball.extraType) return `${ball.extraType === 'noball' ? 'NB' : ball.extraType === 'wide' ? 'WD' : ball.extraType === 'bye' ? 'B' : 'LB'}${ball.extras ? `+${ball.extras}` : ''}`;
  return String(ball.batRuns);
}

export default function BallFeed({ balls, commentary }: Props) {
  if (balls.length === 0) {
    return (
      <div className="card empty">
        <p className="empty__title">No balls yet</p>
        <p className="muted">The first delivery lands in a few seconds. The feed updates itself.</p>
      </div>
    );
  }

  const newestFirst = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <section className="card feed" aria-label="Ball by ball">
      <header className="feed__header">
        <h2>Ball by ball</h2>
        <span className="muted small">{balls.length} deliveries</span>
      </header>
      <ol className="feed__list" aria-live="polite">
        {newestFirst.map((ball) => {
          const text = commentary[ball.seq] ?? ball.commentary;
          return (
            <li key={ball.seq} className={`feed__item ${ball.wicket ? 'feed__item--wicket' : ''}`}>
              <span className="feed__over">
                {ball.over}.{ball.ballInOver}
              </span>
              <span className={`chip ${ball.wicket ? 'chip--wicket' : ball.batRuns >= 4 ? 'chip--boundary' : ''}`}>
                {ball.wicket ? 'W' : chipLabel(ball)}
              </span>
              <div className="feed__body">
                <p className="feed__line">
                  <strong>{ball.bowler}</strong> to <strong>{ball.batter}</strong>
                  {ball.wicket && ball.wicketType ? ` · ${ball.wicketType}` : ''}
                  <span className="muted small"> · {ball.score.runs}/{ball.score.wickets}</span>
                </p>
                {text ? <p className="feed__commentary">{text}</p> : <p className="feed__commentary muted">Commentary coming…</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
