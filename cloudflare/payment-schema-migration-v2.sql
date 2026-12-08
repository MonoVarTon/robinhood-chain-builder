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
ALTER TABLE invoices ADD COLUMN scan_id TEXT REFERENCES reports(scan_id);
ALTER TABLE invoices ADD COLUMN report_hash TEXT;
CREATE INDEX IF NOT EXISTS invoices_scan_id_idx ON invoices(scan_id);
