-- Fresh databases only. Apply numbered D1 migrations after this baseline.
-- Migration 0002 owns token_contract. See README.md for legacy databases.
CREATE TABLE IF NOT EXISTS reports (
  scan_id TEXT PRIMARY KEY,
  report_hash TEXT NOT NULL,
  network TEXT NOT NULL,
  contract TEXT NOT NULL,
  snapshot_block TEXT NOT NULL,
  json_report TEXT NOT NULL,
  markdown_report TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invoices (
  invoice_id TEXT PRIMARY KEY,
  scan_id TEXT NOT NULL REFERENCES reports(scan_id),
  report_hash TEXT NOT NULL,
  idempotency_key_hash TEXT NOT NULL UNIQUE,
  access_token_hash TEXT NOT NULL UNIQUE,
  product TEXT NOT NULL,
  chain_id INTEGER NOT NULL,
  asset TEXT NOT NULL CHECK (asset IN ('ETH', 'USDG')),
  recipient TEXT NOT NULL,
  amount_wei TEXT NOT NULL,
  quoted_usd_cents INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('created', 'awaiting_confirmations', 'confirmed', 'expired', 'mismatch', 'error', 'reorged')),
  fulfillment_status TEXT NOT NULL CHECK (fulfillment_status IN ('awaiting_payment', 'awaiting_confirmations', 'ready', 'delivered', 'manual_review', 'refund_manual_review')),
  tx_hash TEXT UNIQUE,
  observed_block_hash TEXT,
  confirmations INTEGER,
  verification_reason TEXT,
  fulfillment_ref TEXT,
  fulfilled_at TEXT,
  reconciled_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS invoices_tx_hash_idx ON invoices(tx_hash);
CREATE INDEX IF NOT EXISTS invoices_status_idx ON invoices(status);
CREATE INDEX IF NOT EXISTS invoices_fulfillment_status_idx ON invoices(fulfillment_status);
CREATE INDEX IF NOT EXISTS invoices_scan_id_idx ON invoices(scan_id);
