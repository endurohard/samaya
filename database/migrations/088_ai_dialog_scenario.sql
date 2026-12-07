-- Владение сценарием не доказывает доставку и не хранится в журнале решений.
-- Истёкший Contour остаётся барьером для старого LL до явного нового намерения.
CREATE TABLE ai.dialog_scenario (
    company_id uuid NOT NULL,
    channel text NOT NULL CHECK (channel IN ('instagram', 'whatsapp', 'probe')),
    thread_id text NOT NULL CHECK (length(thread_id) BETWEEN 1 AND 200),
    owner text NOT NULL CHECK (owner IN ('legacy', 'contour', 'other')),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    -- История ставит только барьер: продолжение требует актуального нового выбора.
    historical boolean NOT NULL DEFAULT false,
    activated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '24 hours',
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (company_id, channel, thread_id),
    CHECK (expires_at > activated_at)
);
COMMENT ON TABLE ai.dialog_scenario IS 'Текущий сценарий; TTL гасит продолжение, но не разрешает воскресить старый price_dialog. Доставка проверяется отдельно.';
