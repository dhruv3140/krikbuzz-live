import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type MatchState, type Prediction } from '../api';

const BUCKETS = [
  { value: '0-5', label: '0-5 runs', hint: 'Tight over' },
  { value: '6-10', label: '6-10 runs', hint: 'Steady' },
  { value: '11+', label: '11+ runs', hint: 'Big over' },
];

interface Props {
  match: MatchState;
  token: string | null;
  onRequireAuth: () => void;
}

export default function Predict({ match, token, onRequireAuth }: Props) {
  const [mine, setMine] = useState<Prediction[]>([]);
  const [openOver, setOpenOver] = useState<number | null>(match.openOver);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) {
      setMine([]);
      setOpenOver(match.openOver);
      return;
    }
    try {
      const data = await api<{ openOver: number | null; predictions: Prediction[] }>(
        `/api/matches/${match.id}/predictions/me`,
        {},
        token,
      );
      setMine(data.predictions);
      setOpenOver(data.openOver);
    } catch {
      /* keep the last known state */
    }
  }, [match.id, match.openOver, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const currentOver = openOver;
  const already = mine.find((row) => row.innings === match.innings && row.over === currentOver);

  const submit = async (bucket: string) => {
    if (!token) {
      onRequireAuth();
      return;
    }
    if (currentOver === null) return;
    setBusy(bucket);
    setError(null);
    setNotice(null);
    try {
      await api(
        `/api/matches/${match.id}/predictions`,
        { method: 'POST', body: JSON.stringify({ innings: match.innings, over: currentOver, bucket }) },
        token,
      );
      setNotice(`Locked in: over ${currentOver}, ${bucket} runs.`);
      await load();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          onRequireAuth();
        } else if (err.status === 409 && err.body.error === 'locked') {
          setError('That over already started. Predict the next one.');
          await load();
        } else {
          setError(err.message);
        }
      } else {
        setError('Could not save the prediction. Try again.');
      }
    } finally {
      setBusy(null);
    }
  };

  const settled = mine.filter((row) => row.points !== null).slice(0, 5);
  const totalPoints = mine.reduce((sum, row) => sum + (row.points ?? 0), 0);

  return (
    <section className="card predict" aria-label="Predict the next over">
      <header className="row row--between">
        <h2>Predict the over</h2>
        <span className="badge">{totalPoints} pts</span>
      </header>

      {match.status !== 'live' || currentOver === null ? (
        <p className="muted">Predictions are closed for this innings.</p>
      ) : (
        <>
          <p className="muted small">
            Over <strong>{currentOver}</strong> of {match.oversLimit} · locks when the over starts · 10 points exact, 3 adjacent
          </p>
          <div className="buckets" role="group" aria-label="Choose a runs bucket">
            {BUCKETS.map((bucket) => (
              <button
                key={bucket.value}
                type="button"
                className={`bucket ${already?.bucket === bucket.value ? 'bucket--picked' : ''}`}
                aria-pressed={already?.bucket === bucket.value}
                disabled={Boolean(already) || busy !== null}
                onClick={() => void submit(bucket.value)}
              >
                <span className="bucket__label">{bucket.label}</span>
                <span className="bucket__hint">{bucket.hint}</span>
              </button>
            ))}
          </div>
          {!token && (
            <p className="notice">
              <button type="button" className="link" onClick={onRequireAuth}>
                Sign in
              </button>{' '}
              to lock a prediction.
            </p>
          )}
          {already && <p className="notice">Your pick for over {already.over}: {already.bucket}.</p>}
          {notice && <p className="notice notice--ok">{notice}</p>}
          {error && <p className="notice notice--error">{error}</p>}
        </>
      )}

      <div className="settled">
        <h3>Your last overs</h3>
        {settled.length === 0 ? (
          <p className="muted small">Nothing scored yet. Predictions settle at the end of each over.</p>
        ) : (
          <ul>
            {settled.map((row) => (
              <li key={`${row.innings}-${row.over}`}>
                <span>
                  Innings {row.innings} · over {row.over}
                </span>
                <span className="muted">{row.bucket}</span>
                <strong className={row.points === 10 ? 'points points--exact' : 'points'}>+{row.points ?? 0}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
