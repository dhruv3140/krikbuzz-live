import { useCallback, useEffect, useRef, useState } from 'react';
import {
  api,
  clearSession,
  loadSession,
  type Ball,
  type ChatMessage,
  type LeaderboardRow,
  type MatchState,
  type Scorecard,
  type User,
} from './api';
import { connectFeed, type ConnectionStatus, type FeedHandle } from './realtime';
import Scoreboard from './components/Scoreboard';
import BallFeed from './components/BallFeed';
import Predict from './components/Predict';
import Chat from './components/Chat';
import AskMatch from './components/AskMatch';
import Leaderboard from './components/Leaderboard';
import AuthPanel from './components/AuthPanel';

const MATCH_ID = 'demo';
const LAST_STATE_KEY = 'krikbuzz.lastState';

type Tab = 'live' | 'predict' | 'chat' | 'ask' | 'top';

const TABS: { id: Tab; label: string }[] = [
  { id: 'live', label: 'Live' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask' },
  { id: 'top', label: 'Top' },
];

function mergeBalls(existing: Ball[], incoming: Ball): Ball[] {
  if (existing.some((ball) => ball.seq === incoming.seq)) {
    return existing.map((ball) => (ball.seq === incoming.seq ? { ...ball, ...incoming } : ball));
  }
  const next = [...existing, incoming].sort((a, b) => a.seq - b.seq);
  return next.slice(-200);
}

function notifyWicket(ball: Ball): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !document.hidden) return;
  const body = `Wicket! ${ball.batter} ${ball.wicketType ?? 'out'} — ${ball.score.runs}/${ball.score.wickets}`;
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.ready
      .then((registration) => registration.showNotification('Krikbuzz Live', { body, icon: '/icon.svg', tag: `wicket-${ball.seq}` }))
      .catch(() => undefined);
  } else {
    new Notification('Krikbuzz Live', { body });
  }
}

export default function App() {
  const [session, setSession] = useState<{ token: string; user: User } | null>(() => loadSession());
  const [match, setMatch] = useState<MatchState | null>(() => {
    try {
      const raw = localStorage.getItem(LAST_STATE_KEY);
      return raw ? (JSON.parse(raw) as MatchState) : null;
    } catch {
      return null;
    }
  });
  const [scorecard, setScorecard] = useState<Scorecard | null>(null);
  const [balls, setBalls] = useState<Ball[]>([]);
  const [commentary, setCommentary] = useState<Record<number, string>>({});
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [connection, setConnection] = useState<ConnectionStatus>('connecting');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('live');
  const [showAuth, setShowAuth] = useState(false);
  const [notifyState, setNotifyState] = useState<string>(
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  );
  const feedRef = useRef<FeedHandle | null>(null);

  const refreshScorecard = useCallback(async () => {
    try {
      const data = await api<{ scorecard: Scorecard }>(`/api/matches/${MATCH_ID}/scorecard`);
      setScorecard(data.scorecard);
    } catch {
      /* the feed keeps the score correct even if this fails */
    }
  }, []);

  const refreshLeaderboard = useCallback(async () => {
    try {
      const data = await api<{ leaderboard: LeaderboardRow[] }>(`/api/matches/${MATCH_ID}/leaderboard`);
      setLeaderboard(data.leaderboard);
    } catch {
      /* ignore */
    }
  }, []);

  const handleBall = useCallback(
    (ball: Ball) => {
      setBalls((previous) => mergeBalls(previous, ball));
      if (ball.commentary) setCommentary((previous) => ({ ...previous, [ball.seq]: ball.commentary as string }));
      setMatch((previous) =>
        previous
          ? {
              ...previous,
              runs: ball.score.runs,
              wickets: ball.score.wickets,
              overs: ball.score.overs,
              runRate: ball.score.runRate,
              legalBalls: previous.legalBalls + (ball.legal ? 1 : 0),
              over: ball.over,
              ballInOver: ball.ballInOver,
            }
          : previous,
      );
      if (ball.wicket) notifyWicket(ball);
      if (ball.legal && ball.score.overs.endsWith('.0')) {
        void refreshScorecard();
        void refreshLeaderboard();
      }
    },
    [refreshLeaderboard, refreshScorecard],
  );

  useEffect(() => {
    let cancelled = false;

    const handlers = {
      onBall: handleBall,
      onCommentary: (seq: number, text: string) => setCommentary((previous) => ({ ...previous, [seq]: text })),
      onState: (state: MatchState) => {
        setMatch(state);
        try {
          localStorage.setItem(LAST_STATE_KEY, JSON.stringify(state));
        } catch {
          /* storage may be full or blocked */
        }
        if (state.status !== 'live') {
          void refreshScorecard();
          void refreshLeaderboard();
        }
      },
      onLeaderboard: (rows: LeaderboardRow[]) => setLeaderboard(rows),
      onChat: (message: ChatMessage) =>
        setMessages((previous) => (previous.some((item) => item.id === message.id) ? previous : [...previous.slice(-99), message])),
      onOver: () => {
        void refreshScorecard();
        void refreshLeaderboard();
      },
      onStatus: (status: ConnectionStatus) => setConnection(status),
    };

    const boot = async () => {
      setLoading(true);
      setError(null);
      try {
        const [stateRes, ballsRes, chatRes, boardRes] = await Promise.all([
          api<{ match: MatchState; scorecard: Scorecard }>(`/api/matches/${MATCH_ID}`),
          api<{ balls: Ball[] }>(`/api/matches/${MATCH_ID}/balls?since=0&limit=60`),
          api<{ messages: ChatMessage[] }>(`/api/matches/${MATCH_ID}/chat?limit=50`),
          api<{ leaderboard: LeaderboardRow[] }>(`/api/matches/${MATCH_ID}/leaderboard`),
        ]);
        if (cancelled) return;
        setMatch(stateRes.match);
        setScorecard(stateRes.scorecard);
        setBalls(ballsRes.balls);
        setMessages(chatRes.messages);
        setLeaderboard(boardRes.leaderboard);
        const lastSeq = ballsRes.balls.at(-1)?.seq ?? 0;
        feedRef.current?.close();
        feedRef.current = connectFeed(MATCH_ID, lastSeq, handlers);
      } catch {
        if (cancelled) return;
        setError('Could not reach the match server. Retrying live updates…');
        feedRef.current?.close();
        feedRef.current = connectFeed(MATCH_ID, 0, handlers);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void boot();
    return () => {
      cancelled = true;
      feedRef.current?.close();
      feedRef.current = null;
    };
  }, [handleBall, refreshLeaderboard, refreshScorecard]);

  const requestNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    const permission = await Notification.requestPermission();
    setNotifyState(permission);
  };

  const signOut = () => {
    clearSession();
    setSession(null);
    setTab('live');
  };

  const statusLabel = connection === 'live' ? 'Live' : connection === 'connecting' ? 'Connecting' : 'Reconnecting';

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Skip to the match
      </a>

      <header className="topbar">
        <div className="brand">
          <span className="brand__mark" aria-hidden="true" />
          <span className="brand__name">Krikbuzz</span>
          <span className="brand__tag">Live</span>
        </div>
        <div className="topbar__actions">
          <span className={`pill pill--${connection}`} role="status" aria-live="polite">
            {statusLabel}
          </span>
          {notifyState !== 'granted' && notifyState !== 'unsupported' && (
            <button type="button" className="btn btn--ghost btn--small" onClick={() => void requestNotifications()}>
              🔔 Wickets
            </button>
          )}
          {session ? (
            <div className="account">
              <span className="account__name">{session.user.name}</span>
              <button type="button" className="link" onClick={signOut}>
                Sign out
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn--small" onClick={() => setShowAuth(true)}>
              Sign in
            </button>
          )}
        </div>
      </header>

      <main id="main" className="main">
        {error && (
          <div className="banner banner--error" role="alert">
            <span>{error}</span>
            <button type="button" className="link" onClick={() => window.location.reload()}>
              Retry
            </button>
          </div>
        )}

        {loading && !match ? (
          <div className="card skeleton" aria-hidden="true">
            <div className="skeleton__line skeleton__line--wide" />
            <div className="skeleton__line" />
            <div className="skeleton__line skeleton__line--short" />
          </div>
        ) : match ? (
          <div className="layout">
            <div className="layout__main">
              <Scoreboard match={match} scorecard={scorecard} />
              <div id="panel-live" role="tabpanel" aria-labelledby="tab-live" className={`panel panel--live ${tab === 'live' ? 'panel--active' : ''}`}>
                <BallFeed balls={balls} commentary={commentary} />
              </div>
            </div>

            <div className="layout__side">
              <nav className="tabs" role="tablist" aria-label="Match sections">
                {TABS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    id={`tab-${item.id}`}
                    aria-selected={tab === item.id}
                    aria-controls={`panel-${item.id}`}
                    className={`tabs__tab tabs__tab--${item.id} ${tab === item.id ? 'tabs__tab--active' : ''}`}
                    onClick={() => setTab(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </nav>

              <div id="panel-predict" role="tabpanel" aria-labelledby="tab-predict" className={`panel ${tab === 'predict' ? 'panel--active' : ''}`}>
                <Predict match={match} token={session?.token ?? null} onRequireAuth={() => setShowAuth(true)} />
              </div>
              <div id="panel-chat" role="tabpanel" aria-labelledby="tab-chat" className={`panel ${tab === 'chat' ? 'panel--active' : ''}`}>
                <Chat matchId={match.id} messages={messages} session={session} onRequireAuth={() => setShowAuth(true)} />
              </div>
              <div id="panel-ask" role="tabpanel" aria-labelledby="tab-ask" className={`panel ${tab === 'ask' ? 'panel--active' : ''}`}>
                <AskMatch matchId={match.id} token={session?.token ?? null} />
              </div>
              <div id="panel-top" role="tabpanel" aria-labelledby="tab-top" className={`panel ${tab === 'top' ? 'panel--active' : ''}`}>
                <Leaderboard rows={leaderboard} user={session?.user ?? null} />
              </div>
            </div>
          </div>
        ) : (
          <div className="card empty">
            <p className="empty__title">Match data is not available</p>
            <p className="muted">The server did not answer. Check the connection and retry.</p>
            <button type="button" className="btn" onClick={() => window.location.reload()}>
              Retry
            </button>
          </div>
        )}
      </main>

      <footer className="footer">
        <p className="muted small">
          Demo match <code>demo</code> · a new ball every few seconds, simulated server-side · scores, predictions and chat are stored in Postgres.
        </p>
      </footer>

      {showAuth && (
        <AuthPanel
          onClose={() => setShowAuth(false)}
          onSignedIn={(token, user) => {
            setSession({ token, user });
            setShowAuth(false);
          }}
        />
      )}
    </div>
  );
}
