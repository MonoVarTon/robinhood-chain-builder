CREATE TABLE IF NOT EXISTS holder_challenges (
  challenge_id TEXT PRIMARY KEY NOT NULL,
  wallet_address TEXT NOT NULL,
  message TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS holder_challenges_expiry_idx
  ON holder_challenges(expires_at);

CREATE TABLE IF NOT EXISTS holder_proofs (
  proof_hash TEXT PRIMARY KEY NOT NULL,
  wallet_address TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS holder_proofs_expiry_idx
  ON holder_proofs(expires_at);

CREATE TABLE IF NOT EXISTS holder_benefit_usage (
  usage_id TEXT PRIMARY KEY NOT NULL,
  wallet_address TEXT NOT NULL,
  benefit_type TEXT NOT NULL,
  scan_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS holder_benefit_usage_wallet_idx
  ON holder_benefit_usage(wallet_address, benefit_type, created_at);

ALTER TABLE invoices ADD COLUMN benefit_type TEXT NOT NULL DEFAULT 'none';
ALTER TABLE invoices ADD COLUMN benefit_wallet TEXT;
