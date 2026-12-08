-- Снимки не меняют существующие флаги, тексты и обкатку. Пустая конфигурация — legacy.
CREATE TABLE IF NOT EXISTS ai.template_scenarios (
  company_id uuid NOT NULL,
  template_id uuid NOT NULL REFERENCES ai.reply_templates(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  variants jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(variants)='array'),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(company_id,template_id)
);
CREATE TABLE IF NOT EXISTS ai.scenario_assets (
  asset text PRIMARY KEY,
  company_id uuid NOT NULL,
  template_id uuid NOT NULL REFERENCES ai.reply_templates(id) ON DELETE CASCADE,
  sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS ai.scenario_flows (
  company_id uuid NOT NULL,
  channel text NOT NULL,
  thread_id text NOT NULL,
  version bigint NOT NULL CHECK(version>0),
  template_id uuid NOT NULL REFERENCES ai.reply_templates(id) ON DELETE CASCADE,
  settings_version integer NOT NULL,
  owner_version bigint NOT NULL,
  state jsonb NOT NULL,
  delivered_permit text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY(company_id,channel,thread_id)
);
CREATE TABLE IF NOT EXISTS ai.scenario_deliveries (
  permit text PRIMARY KEY,
  company_id uuid NOT NULL,
  channel text NOT NULL,
  thread_id text NOT NULL,
  recipient_id text NOT NULL,
  template_id uuid NOT NULL REFERENCES ai.reply_templates(id) ON DELETE CASCADE,
  settings_version integer NOT NULL,
  city text NOT NULL,
  parts jsonb NOT NULL,
  payloads jsonb NOT NULL,
  owner_version bigint NOT NULL,
  flow_version bigint NOT NULL DEFAULT 0,
  next_state jsonb NOT NULL,
  consumed integer NOT NULL DEFAULT 0 CHECK(consumed>=0),
  provider_ids jsonb,
  confidence double precision NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '10 minutes',
  delivered_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS scenario_delivery_thread ON ai.scenario_deliveries(company_id,channel,thread_id,created_at DESC);
-- Журнал — дополнительный барьер: более новый draft прекращает прежний вопрос.
ALTER TABLE ai.scenario_deliveries ADD COLUMN IF NOT EXISTS decision_log_id bigint REFERENCES ai.reply_log(id) ON DELETE SET NULL;
