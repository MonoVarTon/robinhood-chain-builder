CREATE TABLE IF NOT EXISTS scan_ledger (
  id TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scan_ledger_created_at
  ON scan_ledger(created_at);
