import { useState } from 'react';
import { api, ApiError } from '../api';

interface Props {
  matchId: string;
  token: string | null;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'What is the run rate?',
  'How many wickets have fallen?',
  'Who leads the predictions?',
  'What is the target?',
];

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  start: () => void;
  onresult: ((event: { results: { 0: { 0: { transcript: string } } } }) => void) | null;
  onerror: (() => void) | null;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

export default function AskMatch({ matchId, token }: Props) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);

  const ask = async (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    setAnswer(null);
    setSource(null);
    try {
      const data = await api<{ answer: string; source: string }>(
        `/api/matches/${matchId}/ask`,
        { method: 'POST', body: JSON.stringify({ question: trimmed }) },
        token,
      );
      setAnswer(data.answer);
      setSource(data.source);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The answer service is busy. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const startVoice = () => {
    const speech = window as SpeechWindow;
    const Recognition = speech.SpeechRecognition ?? speech.webkitSpeechRecognition;
    if (!Recognition) {
      setError('Voice input is not supported in this browser. Type the question instead.');
      return;
    }
    const recognition = new Recognition();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript;
      setQuestion(transcript);
      setListening(false);
      void ask(transcript);
    };
    recognition.onerror = () => {
      setListening(false);
      setError('Could not hear that. Try again or type it.');
    };
    setListening(true);
    recognition.start();
  };

  return (
    <section className="card ask" aria-label="Ask the match">
      <header className="row row--between">
        <h2>Ask the match</h2>
        <span className="muted small">Answers only from this match's data</span>
      </header>

      <form
        className="ask__form"
        onSubmit={(event) => {
          event.preventDefault();
          void ask(question);
        }}
      >
        <label className="sr-only" htmlFor="ask-input">
          Your question
        </label>
        <input
          id="ask-input"
          value={question}
          maxLength={300}
          placeholder="Who is the top scorer?"
          onChange={(event) => setQuestion(event.target.value)}
        />
        <button type="button" className="btn btn--ghost" onClick={startVoice} aria-pressed={listening}>
          {listening ? 'Listening…' : '🎙 Voice'}
        </button>
        <button type="submit" className="btn" disabled={loading || question.trim().length === 0}>
          {loading ? 'Thinking…' : 'Ask'}
        </button>
      </form>

      <div className="ask__suggestions">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            className="suggestion"
            onClick={() => {
              setQuestion(suggestion);
              void ask(suggestion);
            }}
          >
            {suggestion}
          </button>
        ))}
      </div>

      {loading && <p className="muted small">Reading the scorecard…</p>}
      {error && <p className="notice notice--error">{error}</p>}
      {answer && (
        <div className="answer" role="status">
          <p>{answer}</p>
          <p className="muted small">
            {source === 'llm' ? 'Grounded in live match data, checked against the scorecard.' : 'Answered from the stored scorecard.'}
          </p>
        </div>
      )}
    </section>
  );
}
