# Architecture

## Shape of the system

```
                    ┌──────────────────────────────┐
   phone / laptop   │  React client (Vite, PWA)    │
   ───────────────► │  scoreboard, feed, predict,  │
                    │  chat, ask, leaderboard      │
                    └──────────┬───────────────────┘
                       REST    │    WebSocket /ws?matchId&since
                    ┌──────────▼───────────────────┐
                    │  Node + Express + ws          │
                    │  ┌──────────────────────────┐ │
                    │  │ routes (auth, matches,   │ │
                    │  │ predictions, chat, ask)  │ │
                    │  └────────────┬─────────────┘ │
                    │  ┌────────────▼─────────────┐ │
                    │  │ matchService             │ │
                    │  │ appendDelivery (serial)  │ │
                    │  │ scorecard, settle overs  │ │
                    │  └────────────┬─────────────┘ │
                    │  ┌────────────▼─────────────┐ │
                    │  │ hub: rooms per match,    │ │
                    │  │ replay + fan-out         │ │
                    │  └──────────────────────────┘ │
                    │  ┌──────────────────────────┐ │
                    │  │ simulator: 1 ball / 2.4s │ │
                    │  └──────────────────────────┘ │
                    │  ┌──────────────────────────┐ │
                    │  │ AI: commentary, ask,     │ │
                    │  │ moderation (Groq/Gemini) │ │
                    │  └──────────────────────────┘ │
                    └──────────┬───────────────────┘
                               │ SQL
                    ┌──────────▼───────────────────┐
                    │ PostgreSQL                   │
                    │ users, matches, balls, overs │
                    │ predictions, chat_messages,  │
                    │ ask_logs                     │
                    └──────────────────────────────┘
```

One Node process serves the API, the WebSocket and the built client. One origin means no CORS
surprises, no second deploy to keep alive, and a WebSocket URL that is always the page's own host.

## Data model

| Table | What it holds | Why |
| --- | --- | --- |
| `users` | id, email, name, password hash (bcrypt), role | `role` is the only source of truth for admin; signup always writes `fan` |
| `matches` | current innings, score, legal balls, target, batting order pointers | The hot row. Read once per request, updated inside the same transaction as the ball |
| `balls` | one row per delivery: `seq`, innings, over, batter, bowler, runs, extras, wicket, score after the ball | The append-only log. Everything else can be rebuilt from it |
| `overs` | runs/wickets/bucket per completed over | Settling predictions once per over instead of recomputing on every read |
| `predictions` | one row per (match, user, innings, over) with `bucket` and `points` | The unique constraint is the "one prediction per fan per over" rule, enforced by the database |
| `chat_messages` | message, author, timestamp | Also the rate-limit ledger: 5 per 10s is a `COUNT(*)` over the last 10 seconds |
| `ask_logs` | question, answer, whether the LLM or the rules answered | Debugging the AI, and an honest record for the walkthrough |

`balls.seq` is unique per match and only ever increases. It is the cursor for both the REST catch-up
(`?since=`) and the WebSocket replay.

## The write path (one ball)

1. The simulator (or `POST /simulate`) builds an outcome: runs off the bat, extras, wicket.
2. `appendDelivery` takes an in-process mutex and opens a transaction:
   `SELECT ... FROM matches FOR UPDATE`, then `MAX(seq)+1`, insert the ball, update the match row,
   rotate strike/bowler, and settle the over if it just ended.
3. The transaction commits. Only then does anything get broadcast.
4. `publish` sends the `ball` event to every socket in the match room, then queues the commentary
   job. Commentary is a follow-up `commentary` message, so a slow LLM never delays a delivery.

Serialising writes in one place is what makes `seq` safe without a distributed lock.

## The read path and replay

A client connects with `since=<lastSeq>`. The hub adds the socket to the match room first, then
queries `balls WHERE seq > since ORDER BY seq`, sends each one as a `ball` message, then a `state`
snapshot, then flushes anything live that arrived during the replay (deduplicated by `seq`). The
client also ignores any `seq` it already has, so a replay can never duplicate or reorder the feed.

## Predictions

- While an over is being bowled, the next over is open. Between overs, the over about to start is open.
- `POST /predictions` rejects anything that is not the open over (`409 locked`), the wrong innings
  (`409 stale_innings`), or a second pick for the same over (`409 already_predicted`).
- When the over completes, its runs are bucketed (`0-5`, `6-10`, `11+`) and every prediction for that
  over is scored: 10 for exact, 3 for a neighbouring bucket, 0 otherwise. The leaderboard is
  recomputed from `predictions` on read, so it is always consistent with the rows.

## AI that cannot invent a number

The failure mode judges look for is a model making up a stat. The design removes the opportunity:

1. **Facts pack.** `buildFacts` reads the scorecard, top scorer, top bowler, recent balls, open over
   and leaderboard from Postgres and renders them as a short block of text. Those are the only
   numbers in the prompt.
2. **Numeric guard.** `isGrounded` extracts every number from the answer and requires each one to
   appear in the facts pack. An answer with a new number is thrown away.
3. **Deterministic fallback.** If the model is unavailable, times out, refuses, or fails the guard,
   `ruleAnswer` answers the common questions (score, top scorer, wickets, run rate, target,
   leaderboard, open over, last balls) from the same facts.
4. **Explicit refusal.** Anything the data cannot answer gets
   "I can only answer from this match's data, and that isn't in it." — never a guess.

Commentary uses the same guard on a single ball's facts, then falls back to a template line.

## Trade-offs

- **Single process, no Redis.** One instance keeps `seq`, rooms and the simulator trivially correct.
  Scaling out needs the hub moved to Redis pub/sub (the brief's G1) and the simulator behind a leader
  lock; the write path is already serialised and would move to a Postgres advisory lock per match.
- **In-process commentary queue.** Fine for one match and one instance; with many matches it becomes
  a worker pool, and the queue should live in the database or a job runner so a restart doesn't drop
  a pending line.
- **Scoreboard derived from the ball log, cached on `matches`.** Reads are cheap, and the log stays
  the source of truth if the cached row is ever wrong.
- **Polling-free client.** No `setInterval` refresh anywhere: everything the UI shows arrives over
  the socket, and REST is only used for the first paint and recovery.

## What breaks first at 100,000 fans

1. **The fan-out loop.** One process writing 100k frames per ball saturates a single event loop. Fix:
   Redis pub/sub with N API pods, and a dedicated gateway tier that only holds sockets.
2. **The room map.** 100k sockets in one process is a memory and file-descriptor problem long before
   it is a CPU problem. Fix: shard by match and by connection id across pods, sticky routing.
3. **The ball transaction.** Every ball takes a row lock on the match; that is correct but it
   serialises all writes for a match. At high write rates the fix is to batch deliveries per over and
   write the over atomically.
4. **The database.** 100k clients reconnecting at once is a replay storm of `seq > since` queries.
   Fix: cache the last N balls per match in memory (or Redis) so replays never touch Postgres, and
   cap replay size with a "fetch the rest over REST" hint.
5. **The LLM.** One call per ball is fine; one call per fan is not. Commentary is already per ball
   and shared, and Ask the match is the endpoint to rate-limit per user.
