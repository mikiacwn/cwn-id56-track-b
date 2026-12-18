-- ReceiptRush schema (DESIGN.md หัวข้อ 2 · 6) · รันตอน db เริ่มครั้งแรก
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('staff','reviewer','admin')),
  unit          TEXT CHECK (unit IN ('U1','U2'))
);

CREATE TABLE IF NOT EXISTS batches (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    INT NOT NULL REFERENCES users(id),
  unit       TEXT,
  urgent     BOOLEAN NOT NULL DEFAULT false,
  size       INT NOT NULL CHECK (size BETWEEN 1 AND 30),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id        UUID NOT NULL REFERENCES batches(id),
  unit            TEXT,
  urgent          BOOLEAN NOT NULL DEFAULT false,
  enqueue_order   INT NOT NULL,
  filename        TEXT NOT NULL,
  file_path       TEXT,
  size_bytes      INT,
  status          TEXT NOT NULL DEFAULT 'QUEUED'
                  CHECK (status IN ('QUEUED','PROCESSING','OK','WARN','ALERT','INVALID','ERROR')),
  original_status TEXT CHECK (original_status IN ('OK','WARN','ALERT','INVALID','ERROR')),
  total           NUMERIC(30,0),
  n_items         INT,
  sum_items       NUMERIC(30,0),
  conf_pct        INT CHECK (conf_pct BETWEEN 0 AND 100),
  raw             JSONB,
  parsed_items    JSONB,
  finish_reason   TEXT,
  attempts        INT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  seq             INT,
  upstream        TEXT,
  request_id      TEXT,
  last_error      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  picked_at       TIMESTAMPTZ,
  lease_until     TIMESTAMPTZ,
  finished_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS items_pick_idx   ON items (status, urgent, created_at, enqueue_order);
CREATE INDEX IF NOT EXISTS items_unit_idx   ON items (unit, created_at);
CREATE INDEX IF NOT EXISTS items_batch_idx  ON items (batch_id);
CREATE INDEX IF NOT EXISTS items_lease_idx  ON items (lease_until) WHERE status = 'PROCESSING';

CREATE TABLE IF NOT EXISTS overrides (
  id          SERIAL PRIMARY KEY,
  item_id     UUID NOT NULL REFERENCES items(id),
  reviewer_id INT NOT NULL REFERENCES users(id),
  old_status  TEXT NOT NULL,
  new_status  TEXT NOT NULL CHECK (new_status IN ('OK','WARN','ALERT','INVALID')),
  reason      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS overrides_item_idx ON overrides (item_id, created_at);

CREATE TABLE IF NOT EXISTS dispatcher_state (
  id                 INT PRIMARY KEY CHECK (id = 1),
  paused             BOOLEAN NOT NULL DEFAULT false,
  consecutive_urgent INT NOT NULL DEFAULT 0,
  next_seq           INT NOT NULL DEFAULT 1
);
INSERT INTO dispatcher_state (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS upstream_stats (
  upstream         TEXT PRIMARY KEY,
  response_count   INT NOT NULL DEFAULT 0,
  last_response_at TIMESTAMPTZ,
  last_ok_at       TIMESTAMPTZ,
  last_fail_at     TIMESTAMPTZ,
  last_ok          BOOLEAN
);
