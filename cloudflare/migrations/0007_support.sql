-- Only authenticated Cloudflare D1 operators can resolve requests.
CREATE TABLE IF NOT EXISTS commercial_support (
 invoice_id TEXT PRIMARY KEY NOT NULL REFERENCES invoices(invoice_id),
 created_at TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','reviewing','resolved'))
);
CREATE INDEX IF NOT EXISTS commercial_support_status ON commercial_support(status,created_at);
