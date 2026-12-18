-- Signed ownership, including unpaid previews. Legacy invoices remain token-only.
CREATE TABLE IF NOT EXISTS commercial_scans (
 scan_id TEXT PRIMARY KEY NOT NULL,
 wallet TEXT NOT NULL,
 created_at TEXT NOT NULL,
 grant_ref TEXT
);
CREATE INDEX IF NOT EXISTS commercial_history ON commercial_scans(wallet,created_at);
CREATE UNIQUE INDEX IF NOT EXISTS commercial_trial ON commercial_scans(wallet) WHERE grant_ref='trial';
CREATE INDEX IF NOT EXISTS commercial_grants ON commercial_scans(grant_ref);
CREATE TABLE IF NOT EXISTS commercial_terms (
 invoice_id TEXT PRIMARY KEY NOT NULL,
 started_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS commercial_wallet ON invoices(benefit_wallet,product,created_at);
-- Freeze the entitlement clock on first confirmation. Every read rechecks settlement status.
CREATE TRIGGER IF NOT EXISTS commercial_confirm AFTER UPDATE OF status ON invoices
WHEN NEW.status='confirmed' AND NEW.product IN ('pro-single','pro-month')
BEGIN
 INSERT OR IGNORE INTO commercial_terms(invoice_id,started_at) VALUES (NEW.invoice_id, NEW.updated_at);
END;
