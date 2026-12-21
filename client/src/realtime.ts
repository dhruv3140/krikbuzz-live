import type { Ball, ChatMessage, LeaderboardRow, MatchState } from './api';

export type ConnectionStatus = 'connecting' | 'live' | 'offline';

export interface OverEvent {
  innings: number;
  over: number;
  runs: number;
  bucket: string;
  settled: number;
}

export interface FeedHandlers {
  onBall: (ball: Ball) => void;
  onCommentary: (seq: number, text: string) => void;
  onState: (state: MatchState, reason: string) => void;
  onLeaderboard: (rows: LeaderboardRow[]) => void;
  onChat: (message: ChatMessage) => void;
  onOver: (event: OverEvent) => void;
  onStatus: (status: ConnectionStatus) => void;
}

export interface FeedHandle {
  close: () => void;
  lastSeq: () => number;
}

/**
 * Native WebSocket feed. Reconnects by itself and always re-asks for everything after the
 * last sequence number it has seen, so a fan who loses network misses nothing.
 */
export function connectFeed(matchId: string, since: number, handlers: FeedHandlers): FeedHandle {
  let socket: WebSocket | null = null;
  let lastSeq = since;
  let closed = false;
  let retry = 0;
  let retryTimer: number | undefined;

  const url = () => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeq}`;
  };

  const open = () => {
    if (closed) return;
    handlers.onStatus(retry === 0 ? 'connecting' : 'offline');
    socket = new WebSocket(url());

    socket.onopen = () => {
      retry = 0;
      handlers.onStatus('live');
    };

    socket.onmessage = (event) => {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      switch (message.type) {
        case 'ball': {
          const ball = message as unknown as Ball;
          if (ball.seq > lastSeq) lastSeq = ball.seq;
          handlers.onBall(ball);
          break;
        }
        case 'commentary':
          handlers.onCommentary(Number(message.seq), String(message.text ?? ''));
          break;
        case 'state':
          handlers.onState(message.state as MatchState, String(message.reason ?? 'tick'));
          break;
        case 'leaderboard':
          handlers.onLeaderboard((message.rows ?? []) as LeaderboardRow[]);
          break;
        case 'chat':
          handlers.onChat(message.message as ChatMessage);
          break;
        case 'over':
          handlers.onOver(message as unknown as OverEvent);
          break;
        default:
          break;
      }
    };

    socket.onclose = () => {
      if (closed) return;
      handlers.onStatus('offline');
      retry += 1;
      const delay = Math.min(10_000, 800 * 2 ** Math.min(retry, 4));
      retryTimer = window.setTimeout(open, delay);
    };

    socket.onerror = () => {
      socket?.close();
    };
  };

  open();

  return {
    close: () => {
      closed = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      socket?.close();
    },
    lastSeq: () => lastSeq,
  };
}
