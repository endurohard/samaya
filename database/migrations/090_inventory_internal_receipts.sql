-- Внутреннее пространство номеров отделено маркером: старые номера поставщиков не меняем.
BEGIN;
ALTER TABLE inventory.supplier_invoices
  ADD COLUMN IF NOT EXISTS invoice_number_kind TEXT NOT NULL DEFAULT 'manual'
    CHECK (invoice_number_kind IN ('manual', 'internal'));
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_internal_number
  ON inventory.supplier_invoices(company_id, invoice_number)
  WHERE invoice_number_kind = 'internal';
CREATE TABLE IF NOT EXISTS inventory.receipt_number_counters (
  company_id UUID NOT NULL,
  invoice_date DATE NOT NULL,
  last_number BIGINT NOT NULL CHECK (last_number > 0),
  PRIMARY KEY (company_id, invoice_date)
);
CREATE TABLE IF NOT EXISTS inventory.receipt_requests (
  company_id UUID NOT NULL,
  request_key UUID NOT NULL,
  fingerprint TEXT NOT NULL,
  response JSONB,
  PRIMARY KEY (company_id, request_key)
);
COMMIT;
