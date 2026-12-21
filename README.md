# Krikbuzz Live

A live cricket match centre: a scoreboard that moves ball by ball, a ball-by-ball feed with AI
commentary, over-by-over run predictions with a live leaderboard, fan chat with AI moderation, and
"Ask the match" — an AI that answers only from the stored match data.

Built for India AI Open 2026, Round 2 (Full Stack Developer, Build level).

- Live link: _filled in after deploy_
- Demo match id: `demo` (the simulator bowls to it forever, one ball every ~2.4s)

## Stack

| Layer | Choice |
| --- | --- |
| Client | React 18 + TypeScript + Vite, mobile-first, installable PWA |
| API | Node 22 + Express + TypeScript |
| Realtime | `ws` (native WebSocket at `/ws`), server-side fan-out |
| Storage | PostgreSQL (`pg`), one schema applied at boot |
| AI | Groq (OpenAI-compatible) or Gemini, behind one small provider layer |

The API server also serves the built client, so production is one service and one origin.

## Run it locally

```bash
npm install
cp .env.example .env          # set DATABASE_URL and JWT_SECRET
npm run build                 # builds client + server
npm start                     # http://localhost:8080
```

You need a Postgres database. Any of these work:

```bash
# a local Postgres
createdb krikbuzz
DATABASE_URL=postgres://localhost:5432/krikbuzz npm start

# or the zero-install dev stack: PGlite (Postgres in WASM) + server + contract smoke test
node scripts/devstack.mjs
```

`scripts/devstack.mjs` starts PGlite on port 5433, boots the API on 8099, and runs
`scripts/smoke.mjs`, which checks every required endpoint, the WebSocket replay, 50-client fan-out,
prediction locking, chat rate limiting, moderation and the AI answers.

## Test logins

Created automatically at boot (override with env vars):

| Role | Email | Password |
| --- | --- | --- |
| Fan (predictions, chat, leaderboard) | `fan@krikbuzz.dev` | `FanPass123!` |

Anyone can create their own fan account in the app.

The admin account (the only role allowed to call `/simulate`) is seeded from `ADMIN_EMAIL` and
`ADMIN_PASSWORD`, which are set as environment variables on the host and are deliberately not
published in this repository.

## Required contract

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/health` | `{"status":"ok"}` |
| POST | `/api/auth/signup` | `{email,password,name}` → `{token,user}` |
| POST | `/api/auth/login` | `{email,password}` → `{token,user}` |
| GET | `/api/matches` | all matches with live state |
| GET | `/api/matches/:id` | state + scorecard |
| GET | `/api/matches/:id/balls?since=<seq>` | `{balls:[...]}` — every ball after `seq` |
| WS | `/ws?matchId=<id>&since=<seq>` | every ball is `{"type":"ball","seq":N,...}` |
| POST | `/api/matches/:id/predictions` | `{innings,over,bucket}` with bucket `0-5` / `6-10` / `11+` |
| GET | `/api/matches/:id/leaderboard` | points per fan |
| POST | `/api/matches/:id/chat` | `{text}`, 422 when moderation blocks it |
| POST | `/api/matches/:id/ask` | `{question}` → `{answer}` |
| POST | `/api/matches/:id/simulate` | admin only, `{count}` |

Extras the client uses: `/api/matches/:id/scorecard`, `/api/matches/:id/chat`,
`/api/matches/:id/predictions/me`, `/api/auth/me`.

### WebSocket protocol

Every message is JSON with a `type`:

- `hello` — sent on connect, echoes `matchId` and `since`
- `ball` — one delivery, with an increasing integer `seq` and the score after it
- `commentary` — the AI line for a `seq`, sent after the ball so it never delays the feed
- `state` — full match state (on connect, innings break, result, new match)
- `leaderboard`, `chat`, `over` — leaderboard changes, new chat messages, settled overs

A reconnecting client opens `/ws?matchId=demo&since=<lastSeq>`; the server replays every ball after
`lastSeq` in order, then sends `state`, then live balls. Live messages that arrive during the replay
are buffered and flushed afterwards, so ordering is preserved.

## Feature status

| Requirement | Status |
| --- | --- |
| M1 Auth + server-enforced fan/admin roles | Done — JWT bearer, `requireAuth` / `requireAdmin` on the server |
| M2 Sequenced deliveries + correct scorecard | Done — `seq` per match, overs count legal balls only |
| M3 Realtime fan-out + reconnect replay | Done — tested with 50 concurrent clients and a forced reconnect |
| M4 Over predictions, locking, 10/3 scoring, leaderboard | Done — one row per fan per over, settled when the over completes |
| M5 Chat with 5/10s rate limit + AI moderation (422) | Done — blocklist + LLM classifier |
| M6 AI commentary + grounded Ask the match | Done — ball-data-only commentary, facts-only answers with a numeric guard |
| M7 Responsive UI, loading/empty/error states, a11y | Done — mobile-first, `aria-live`, keyboard and screen-reader labels |
| G1 Scale the hub across instances with Redis | Not done — single process by design, see ARCHITECTURE.md |
| G2 AI innings summary | Planned |
| Bonus: wicket notifications | Done — service worker notification when the tab is hidden |
| Bonus: offline PWA scorecard | Done — cached shell + last scorecard |
| Bonus: voice Ask the match | Done — Web Speech API where the browser supports it |

## AI usage log

This is the honest log of where AI was used, as the brief asks.

- **Build:** the project was written with an AI coding assistant (Claude) driving the editor,
  with the architecture, data model and every design decision reviewed and rewritten by hand.
  Every file in `server/src` and `client/src` was read and edited deliberately; nothing was
  pasted in blind. The commit history shows the work split across days rather than one dump.
- **Commentary:** one LLM call per ball. The prompt receives only the delivery facts (bowler,
  batter, runs, extras, wicket, score) and the answer is rejected unless every number in it also
  appears in those facts; otherwise a deterministic template line is used.
- **Ask the match:** the server builds a facts pack from Postgres (score, top scorer, top bowler,
  recent balls, leaderboard, open over) and the model is told to answer only from it. The answer is
  checked with the same numeric guard; if it fails, or the model is unavailable, a rule-based
  answerer handles the common questions and anything else gets an explicit refusal.
- **Moderation:** a blocklist runs first (instant), then a small model classifies the message and
  anything it flags is rejected with HTTP 422.
- **What the AI never does:** invent a stat, write the score, or block the feed. Commentary is
  generated after the ball is broadcast, in a queue.

## Tests

```bash
npm test                 # unit tests for the scorecard, buckets, scoring and grounding guard
node scripts/devstack.mjs  # boots the app on PGlite and runs the full contract smoke test
```
