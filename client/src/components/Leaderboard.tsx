import type { LeaderboardRow, User } from '../api';

interface Props {
  rows: LeaderboardRow[];
  user: User | null;
}

export default function Leaderboard({ rows, user }: Props) {
  return (
    <section className="card leaderboard" aria-label="Prediction leaderboard">
      <header className="row row--between">
        <h2>Leaderboard</h2>
        <span className="muted small">10 exact · 3 adjacent</span>
      </header>
      {rows.length === 0 ? (
        <p className="muted small">Nobody has scored yet. Be the first: predict an over.</p>
      ) : (
        <table>
          <caption className="sr-only">Prediction points for this match</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Fan</th>
              <th scope="col">Pts</th>
              <th scope="col">Preds</th>
              <th scope="col">Exact</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.userId} className={row.userId === user?.id ? 'leaderboard__me' : ''}>
                <td>{index + 1}</td>
                <td>{row.name}</td>
                <td>
                  <strong>{row.points}</strong>
                </td>
                <td>{row.predictions}</td>
                <td>{row.exact}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
