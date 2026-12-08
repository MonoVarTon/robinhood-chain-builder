ALTER TABLE invoices ADD COLUMN token_contract TEXT;
CREATE INDEX IF NOT EXISTS invoices_token_contract_idx ON invoices(token_contract);
