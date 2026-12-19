-- В диалоге подставляется один город, в ручном коде без города — обе цены.
-- Убираем только сумму из первой строки исходного шаблона, сохраняя правки ниже.
UPDATE ai.reply_templates
   SET body = regexp_replace(body, '^(CONTOUR LIFT [^\r\n]*)300[.]000₽', '\1{цена:contour_lift}')
 WHERE topic = 'contour_lift' AND body ~ '^CONTOUR LIFT [^\r\n]*300[.]000₽';

-- Явный перевод кириллицы нужен в кластерах с LC_CTYPE=C. Имена в каталоге
-- сравниваются как слова, а не как регулярные выражения администратора.
CREATE OR REPLACE FUNCTION ai.reply_words(value text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT ' ' || trim(regexp_replace(lower(translate(coalesce(value,''),
    'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯё', 'абвгдеежзийклмнопрстуфхцчшщъыьэюяе')) COLLATE "C",
    '[^а-яa-z0-9]+',' ','g')) || ' '
$$;

-- Общая последняя проверка для двух сервисов: проверяем и готовый текст
-- без ссылки на шаблон (старый черновик, очередь, ручная вставка).
CREATE OR REPLACE FUNCTION ai.reply_is_unsafe(tenant uuid, message text, topic_key text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE
  words text := ai.reply_words(message);
  amount text[];

  contour boolean := words LIKE '% contour lift %' OR words LIKE '% контур лифт %';
BEGIN
  IF tenant IS NULL OR message ~ '[{][^{}]*(цена|ЦЕНА|price|PRICE)' OR topic_key = 'price_chin' THEN RETURN true; END IF;
  IF contour THEN
    -- Компонент утверждённого комплекса не самостоятельное предложение.
    words := replace(words,' лл овал лица средней нижней трети и шеи ', ' ');
    -- В очереди могла остаться старая шапка даже после правки шаблона.
    -- Суммы других услуг в отдельных строках не относятся к Contour.
    FOR amount IN
      SELECT regexp_matches(line, '([0-9]{2,3}[ .,  ][0-9]{3}|[0-9]{5,})', 'g')
        FROM regexp_split_to_table(message, E'[\r\n]+') line
       WHERE ai.reply_words(line) ~ ' (contour lift|контур лифт) '
    LOOP
      IF NOT EXISTS (SELECT FROM ai.price_zones z WHERE z.company_id=tenant
          AND z.zone_key='contour_lift' AND z.enabled AND NOT z.by_weight
          AND regexp_replace(amount[1],'[^0-9]','','g')::numeric IN (z.price_kaspiysk,z.price_moscow))
      THEN RETURN true; END IF;
    END LOOP;
  END IF;
  RETURN EXISTS (
    SELECT FROM ai.retired_services r
     WHERE r.company_id=tenant AND (
       topic_key IN (r.zone_key, 'price_' || r.zone_key)
       OR (r.zone_key='chin' AND words COLLATE "C" ~ ' (подбород(ок|к[а-я]*)|овал(а|у|ом|е)?) ')
       OR EXISTS (SELECT FROM unnest(array[r.title,r.zone_key] || r.aliases) AS alias
                   WHERE length(ai.reply_words(alias)) > 2 AND strpos(words,ai.reply_words(alias)) > 0)
     )
  );
END
$$;
