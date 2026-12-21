import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type ChatMessage, type User } from '../api';

interface Props {
  matchId: string;
  messages: ChatMessage[];
  session: { token: string; user: User } | null;
  onRequireAuth: () => void;
}

export default function Chat({ matchId, messages, session, onRequireAuth }: Props) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages.length]);

  const send = async () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!session) {
      onRequireAuth();
      return;
    }
    setSending(true);
    setError(null);
    try {
      await api(`/api/matches/${matchId}/chat`, { method: 'POST', body: JSON.stringify({ text: trimmed }) }, session.token);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) onRequireAuth();
        else if (err.status === 429) setError('Slow down: 5 messages every 10 seconds.');
        else if (err.status === 422) setError('That message was blocked by moderation. Keep it civil.');
        else setError(err.message);
      } else {
        setError('Could not send. Check your connection.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="card chat" aria-label="Fan chat">
      <header className="row row--between">
        <h2>Fan chat</h2>
        <span className="muted small">5 per 10s · AI moderated</span>
      </header>

      <div className="chat__list" ref={listRef} role="log" aria-live="polite">
        {messages.length === 0 ? (
          <p className="muted small">No messages yet. Say something about the match.</p>
        ) : (
          messages.map((message) => (
            <p key={message.id} className={`chat__message ${message.userId === session?.user.id ? 'chat__message--mine' : ''}`}>
              <span className="chat__name">{message.name}</span>
              <span>{message.text}</span>
            </p>
          ))
        )}
      </div>

      {error && <p className="notice notice--error">{error}</p>}

      <form
        className="chat__form"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label className="sr-only" htmlFor="chat-input">
          Message
        </label>
        <input
          id="chat-input"
          value={text}
          maxLength={280}
          placeholder={session ? 'Cheer, predict, complain…' : 'Sign in to chat'}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className="btn" disabled={sending || text.trim().length === 0}>
          {sending ? 'Sending…' : 'Send'}
        </button>
      </form>
    </section>
  );
}
