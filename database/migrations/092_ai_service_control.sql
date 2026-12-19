CREATE TABLE IF NOT EXISTS ai.welcome_settings (
 company_id uuid PRIMARY KEY, enabled boolean NOT NULL DEFAULT false,
 idle_days integer NOT NULL DEFAULT 7 CHECK(idle_days BETWEEN 1 AND 365),
 approved_body text NOT NULL, updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai.retired_services (
 company_id uuid NOT NULL, zone_key text NOT NULL, title text NOT NULL, aliases text[] NOT NULL,
 replacement_key text, retired_at timestamptz NOT NULL DEFAULT now(), retired_by uuid,
 PRIMARY KEY(company_id,zone_key), CHECK(replacement_key IS DISTINCT FROM zone_key)
);
CREATE TABLE IF NOT EXISTS ai.retired_drafts (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, company_id uuid NOT NULL, zone_key text NOT NULL,
 thread_id text NOT NULL, draft text NOT NULL, draft_at timestamptz, safe boolean, archived_at timestamptz DEFAULT now()
);
CREATE OR REPLACE FUNCTION ai.guard_retired_zone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.enabled AND EXISTS(SELECT FROM ai.retired_services WHERE company_id=NEW.company_id AND zone_key=NEW.zone_key) THEN
   RAISE EXCEPTION 'Услуга снята с продажи' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_retired_zone ON ai.price_zones;
CREATE TRIGGER guard_retired_zone BEFORE INSERT OR UPDATE OF enabled ON ai.price_zones FOR EACH ROW EXECUTE FUNCTION ai.guard_retired_zone();
DO $$
DECLARE tenant constant uuid := '00000000-0000-0000-0000-000000000001';
BEGIN
 UPDATE ai.price_zones SET enabled=false,updated_at=now() WHERE company_id=tenant AND zone_key='chin' AND enabled;
 INSERT INTO ai.retired_services(company_id,zone_key,title,aliases,replacement_key)
 SELECT company_id,zone_key,title,ARRAY['подбородок','второй подбородок','овал лица','подбородка','подбородку','овала лица'], 'contour_lift'
 FROM ai.price_zones WHERE company_id=tenant AND zone_key='chin' AND NOT enabled ON CONFLICT DO NOTHING;
 IF FOUND THEN
   UPDATE ai.reply_templates SET matcher=replace(matcher, 'галифе, подбородок, колени','галифе, колени'),updated_at=now()
   WHERE company_id=tenant AND topic='liposakciya_ruk' AND matcher LIKE '%галифе, подбородок, колени%';
   WITH old AS (SELECT * FROM instagram.threads WHERE company_id=tenant AND ai_draft ~ '[Пп][Оо][Дд][Бб][Оо][Рр][Оо][Дд]' AND ai_draft ~ '(150|200)[[:space:].,  ]?000' FOR UPDATE),
   archived AS (INSERT INTO ai.retired_drafts(company_id,zone_key,thread_id,draft,draft_at,safe)
    SELECT tenant,'chin',thread_id,ai_draft,ai_draft_at,ai_safe FROM old RETURNING thread_id)
   UPDATE instagram.threads SET ai_draft=NULL,ai_draft_at=NULL,ai_safe=NULL WHERE company_id=tenant AND thread_id IN (SELECT thread_id FROM archived);
 END IF;
END $$;
