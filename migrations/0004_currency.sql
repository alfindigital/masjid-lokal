ALTER TABLE masjids ADD COLUMN currency TEXT NOT NULL DEFAULT 'IDR'
  CHECK (currency IN ('IDR', 'USD', 'MYR', 'SAR'));

CREATE TRIGGER masjid_currency_locked BEFORE UPDATE OF currency ON masjids
WHEN NEW.currency IS NOT OLD.currency
BEGIN
  SELECT RAISE(ABORT, 'masjid currency immutable');
END;
