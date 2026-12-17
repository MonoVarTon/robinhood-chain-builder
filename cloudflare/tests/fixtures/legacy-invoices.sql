-- Synthetic pre-v2 ledger. No real accounts, reports or payments.
CREATE TABLE invoices (
  invoice_id TEXT PRIMARY KEY,
  idempotency_key_hash TEXT NOT NULL UNIQUE,
  access_token_hash TEXT NOT NULL UNIQUE,
  product TEXT NOT NULL,
  chain_id INTEGER NOT NULL,
  asset TEXT NOT NULL,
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
CREATE INDEX invoices_tx_hash_idx ON invoices(tx_hash);
CREATE INDEX invoices_status_idx ON invoices(status);
CREATE INDEX invoices_fulfillment_status_idx ON invoices(fulfillment_status);
INSERT INTO invoices (invoice_id,idempotency_key_hash,access_token_hash,product,chain_id,asset,recipient,amount_wei,quoted_usd_cents,created_at,expires_at,status,fulfillment_status,updated_at)
VALUES ('old-1','id-1','access-1','test',4663,'USDC','test','1000000',100,'2026-01-01','2026-01-02','created','awaiting_payment','2026-01-01'),
       ('old-2','id-2','access-2','test',4663,'USDT','test','2000000',200,'2026-01-01','2026-01-02','created','awaiting_payment','2026-01-01');
