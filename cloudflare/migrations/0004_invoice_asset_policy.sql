-- Older ledgers have no asset CHECK and can contain historical USDC/USDT.
-- Keep those rows readable and allow status updates without changing the asset.
CREATE TRIGGER invoices_allowed_asset_insert
BEFORE INSERT ON invoices
WHEN NEW.asset IS NULL OR NEW.asset NOT IN ('ETH', 'USDG')
BEGIN
  SELECT RAISE(ABORT, 'Unsupported invoice asset');
END;

CREATE TRIGGER invoices_immutable_asset
BEFORE UPDATE OF asset ON invoices
WHEN NEW.asset IS NOT OLD.asset
BEGIN
  SELECT RAISE(ABORT, 'Invoice asset is immutable');
END;
