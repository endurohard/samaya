-- Без backfill: существующая смена не доказывает, кто и когда её изменил.
CREATE TABLE IF NOT EXISTS salons.schedule_audit (
  id          BIGSERIAL PRIMARY KEY,
  company_id  UUID NOT NULL,
  master_id   UUID NOT NULL,
  work_date   DATE NOT NULL,
  actor_id    UUID,
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  before      JSONB,
  after       JSONB,
  CHECK (before IS DISTINCT FROM after)
);

CREATE INDEX IF NOT EXISTS idx_schedule_audit_master_date
  ON salons.schedule_audit (company_id, master_id, work_date);

-- Только проверка: не переписываем профиль. Проба имени не перечисляет
-- весь системный каталог часовых поясов на каждый запрос журнала/слотов.
CREATE OR REPLACE FUNCTION salons.pg_company_timezone(zone_name text) RETURNS text
LANGUAGE plpgsql STABLE STRICT AS $$
BEGIN
  IF length(zone_name) > 64 OR zone_name !~ '^[A-Za-z][A-Za-z0-9_+/-]*$' THEN
    RETURN NULL;
  END IF;
  -- Одинаковое сокращение может означать разные зоны (например, IST),
  -- а CET в PostgreSQL может быть фиксированным, хотя Intl учитывает DST.
  IF position('/' IN zone_name) = 0 AND upper(zone_name) NOT IN ('UTC', 'GMT', 'UCT', 'ZULU')
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_abbrevs WHERE abbrev = upper(zone_name)) THEN
    RETURN NULL;
  END IF;
  PERFORM pg_catalog.timezone(zone_name, TIMESTAMPTZ '2000-01-01 00:00:00+00');
  RETURN zone_name;
EXCEPTION WHEN invalid_parameter_value THEN
  RETURN NULL;
END;
$$;

-- Booking-service и проверка правки графика должны одинаково выбирать
-- абсолютную границу в неоднозначный час. Две оценки смещения соответствуют
-- zonedWallTimeToUtc; прямой перевод настенного времени в TZ меняет это правило.
CREATE OR REPLACE FUNCTION salons.schedule_wall_instant(
  wall timestamp without time zone, zone_name text, fallback_offset interval
) RETURNS timestamp with time zone
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN zone_name IS NULL THEN wall AT TIME ZONE fallback_offset
              ELSE guess0 - (timezone(zone_name, guess1) - timezone('UTC', guess1)) END
    FROM (SELECT wall AT TIME ZONE 'UTC' AS guess0) g0
    CROSS JOIN LATERAL (SELECT guess0 - (timezone(zone_name, guess0) - wall) AS guess1) g1;
$$;
