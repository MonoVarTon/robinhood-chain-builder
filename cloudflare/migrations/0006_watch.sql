CREATE TABLE IF NOT EXISTS commercial_watch (
 id TEXT PRIMARY KEY NOT NULL,
 wallet TEXT NOT NULL,
 invoice_id TEXT NOT NULL,
 network TEXT NOT NULL CHECK(network IN ('mainnet','testnet')),
 contract TEXT NOT NULL,
 until TEXT NOT NULL,
 updated TEXT,
 status TEXT NOT NULL DEFAULT 'pending',
 changes TEXT NOT NULL DEFAULT '[]',
 baseline TEXT,
 due INTEGER NOT NULL DEFAULT 0,
 UNIQUE(wallet,network,contract)
);
CREATE INDEX IF NOT EXISTS watch_due ON commercial_watch(due);
CREATE INDEX IF NOT EXISTS watch_invoice ON commercial_watch(invoice_id);
CREATE INDEX IF NOT EXISTS watch_until ON commercial_watch(until);
