-- Назначение по умолчанию отсутствует: после миграции ничего не отправляется.
CREATE TABLE inventory.low_stock_config (
  company_id uuid PRIMARY KEY REFERENCES users.companies(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users.users(id) ON DELETE CASCADE,
  assignment_id uuid NOT NULL DEFAULT uuid_generate_v4(),
  telegram_chat_id bigint CHECK (telegram_chat_id > 0),
  telegram_bot_hash bytea,
  link_hash bytea,
  link_bot_hash bytea,
  link_expires_at timestamptz,
  CHECK ((telegram_chat_id IS NULL) = (telegram_bot_hash IS NULL)),
  CHECK ((link_hash IS NULL) = (link_expires_at IS NULL)),
  CHECK ((link_hash IS NULL) = (link_bot_hash IS NULL)),
  CHECK (user_id IS NOT NULL OR (telegram_chat_id IS NULL AND link_hash IS NULL))
);

-- Снимок для CRM хранится даже при сбое доставки или восстановлении остатка.
CREATE TABLE inventory.low_stock_alerts (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id uuid NOT NULL REFERENCES users.companies(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES inventory.products(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users.users(id) ON DELETE SET NULL,
  assignment_id uuid NOT NULL,
  product_name text NOT NULL,
  unit text NOT NULL,
  stock_qty numeric NOT NULL,
  min_stock numeric NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  telegram_attempted_at timestamptz,
  telegram_sent_at timestamptz
);

CREATE UNIQUE INDEX low_stock_alert_open
  ON inventory.low_stock_alerts(company_id, product_id, assignment_id) WHERE resolved_at IS NULL;
CREATE INDEX low_stock_alert_inbox
  ON inventory.low_stock_alerts(company_id, user_id, created_at DESC, id DESC);
CREATE INDEX low_stock_alert_pending
  ON inventory.low_stock_alerts(company_id, assignment_id, created_at, id)
  WHERE resolved_at IS NULL AND telegram_attempted_at IS NULL;
