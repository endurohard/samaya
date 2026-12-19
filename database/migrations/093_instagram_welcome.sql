-- Резервируем попытку ДО Graph: тайм-аут не доказывает недоставку.
CREATE TABLE IF NOT EXISTS instagram.welcome_claims (
  company_id uuid NOT NULL,
  thread_id text NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (company_id, thread_id)
);
