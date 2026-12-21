CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL,
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'fan',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id text PRIMARY KEY,
  title text NOT NULL,
  team_a text NOT NULL,
  team_b text NOT NULL,
  status text NOT NULL DEFAULT 'live',
  innings int NOT NULL DEFAULT 1,
  innings_of int NOT NULL DEFAULT 1,
  batting_team text NOT NULL,
  bowling_team text NOT NULL,
  runs int NOT NULL DEFAULT 0,
  wickets int NOT NULL DEFAULT 0,
  legal_balls int NOT NULL DEFAULT 0,
  target int,
  overs_limit int NOT NULL DEFAULT 5,
  striker_index int NOT NULL DEFAULT 0,
  non_striker_index int NOT NULL DEFAULT 1,
  next_batter_index int NOT NULL DEFAULT 2,
  bowler_index int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS balls (
  id bigserial PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq int NOT NULL,
  innings int NOT NULL,
  innings_of int NOT NULL,
  over_no int NOT NULL,
  ball_in_over int NOT NULL,
  batter text NOT NULL,
  bowler text NOT NULL,
  runs int NOT NULL,
  bat_runs int NOT NULL,
  extras int NOT NULL DEFAULT 0,
  extra_type text,
  is_wicket boolean NOT NULL DEFAULT false,
  wicket_type text,
  is_legal boolean NOT NULL,
  score_runs int NOT NULL,
  score_wickets int NOT NULL,
  score_legal_balls int NOT NULL,
  commentary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, seq)
);

CREATE INDEX IF NOT EXISTS balls_match_seq_idx ON balls (match_id, seq);
CREATE INDEX IF NOT EXISTS balls_match_innings_idx ON balls (match_id, innings, over_no);

CREATE TABLE IF NOT EXISTS overs (
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  innings int NOT NULL,
  over_no int NOT NULL,
  runs int NOT NULL,
  wickets int NOT NULL,
  legal_balls int NOT NULL,
  bucket text NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, innings, over_no)
);

CREATE TABLE IF NOT EXISTS predictions (
  id bigserial PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings int NOT NULL,
  over_no int NOT NULL,
  bucket text NOT NULL,
  points int,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, user_id, innings, over_no)
);

CREATE INDEX IF NOT EXISTS predictions_match_idx ON predictions (match_id, innings, over_no);

CREATE TABLE IF NOT EXISTS chat_messages (
  id bigserial PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  name text NOT NULL,
  text text NOT NULL,
  moderated boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_match_idx ON chat_messages (match_id, id DESC);

CREATE TABLE IF NOT EXISTS ask_logs (
  id bigserial PRIMARY KEY,
  match_id text NOT NULL,
  user_id uuid,
  question text NOT NULL,
  answer text NOT NULL,
  source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
