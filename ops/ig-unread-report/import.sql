-- Ключ из журнала samaya-ig-unread — первые 10 символов SHA256(JSON.stringify([company,thread,mid])).
-- Совпадение должно быть единственным в окне обработки. Общий счётчик или одинаковые тексты не доказательство.
WITH events AS (
  SELECT DISTINCT stamp, key, status FROM jsonb_to_recordset(:'events'::jsonb)
    AS e(stamp timestamptz, key text, status text)
), matches AS (
  SELECT m.company_id,m.thread_id,m.ig_id,e.status,e.stamp,
         count(*) OVER (PARTITION BY e.stamp,e.key,e.status) AS hits
  FROM events e JOIN instagram.messages m ON
    m.company_id='00000000-0000-0000-0000-000000000001'
    AND m.sent_at BETWEEN e.stamp-interval '5 minutes' AND e.stamp
    AND m.from_me AND m.author_id IS NULL AND m.author_name='Ассистент'
    AND left(encode(sha256(convert_to('[' || to_json(m.company_id)::text || ',' ||
      to_json(m.thread_id)::text || ',' || to_json(m.ig_id)::text || ']', 'UTF8')), 'hex'),10)=e.key
), latest AS (
  -- В одной пачке могут быть и подтверждение действия, и новое входящее.
  SELECT DISTINCT ON (company_id,thread_id,ig_id,incoming) company_id,thread_id,ig_id,status,stamp,
         starts_with(status,'incoming_') AS incoming
  FROM matches WHERE hits=1
  ORDER BY company_id,thread_id,ig_id,incoming,(status='confirmed') DESC,stamp DESC
), observations AS (
  INSERT INTO instagram.assistant_incoming_results AS old(company_id,thread_id,ig_id,status,checked_at)
  SELECT company_id,thread_id,ig_id,status,stamp FROM latest WHERE incoming
  ON CONFLICT (company_id,thread_id,ig_id) DO UPDATE
  SET status=excluded.status,checked_at=excluded.checked_at
  WHERE old.checked_at<excluded.checked_at
)
INSERT INTO instagram.assistant_unread_results AS old(company_id,thread_id,ig_id,status,checked_at)
SELECT company_id,thread_id,ig_id,status,stamp FROM latest WHERE NOT incoming
ON CONFLICT (company_id,thread_id,ig_id) DO UPDATE
SET status=excluded.status,checked_at=excluded.checked_at
WHERE old.status<>'confirmed' AND (excluded.status='confirmed' OR old.checked_at<excluded.checked_at);
