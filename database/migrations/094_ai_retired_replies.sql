-- В диалоге подставляется один город, в ручном коде без города — обе цены.
-- Убираем только сумму из первой строки исходного шаблона, сохраняя правки ниже.
UPDATE ai.reply_templates
   SET body = regexp_replace(body, '^(CONTOUR LIFT [^\r\n]*)300[.]000₽', '\1{цена:contour_lift}')
 WHERE company_id = '00000000-0000-0000-0000-000000000001'
   AND topic = 'contour_lift' AND body ~ '^CONTOUR LIFT [^\r\n]*300[.]000₽';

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
  part text;
  in_contour boolean := false;
  city_pattern constant text := '(москв[аеу]|мск|каспийск[ае]?)';
  city text;
  pair text[];
  price numeric;
  moscow numeric;
  kaspiysk numeric;

  contour boolean := words LIKE '% contour lift %' OR words LIKE '% контур лифт %';
BEGIN
  IF tenant IS NULL OR message ~ '[{][^{}]*(цена|ЦЕНА|price|PRICE)' OR topic_key = 'price_chin' THEN RETURN true; END IF;
  IF contour THEN
    -- Компонент утверждённого комплекса не самостоятельное предложение.
    words := replace(words,' лл овал лица средней нижней трети и шеи ', ' ');
    SELECT z.price_moscow, z.price_kaspiysk INTO moscow, kaspiysk
      FROM ai.price_zones z WHERE z.company_id=tenant
       AND z.zone_key='contour_lift' AND z.enabled AND NOT z.by_weight;

    -- Сначала склеиваем разряды, иначе запятая в 300,000 выглядит как конец пары.
    FOR part IN
      SELECT ai.reply_words(fragment) FROM regexp_split_to_table(
        regexp_replace(message, '(?<![0-9])([0-9]{2,3})[ .,  \t]+([0-9]{3})(?![0-9])', '\1\2', 'g'),
        '[\r\n;/|•]+|(?<=[0-9]{5}\s*₽?\s*),') fragment
    LOOP
      CONTINUE WHEN part = '  ';
      -- После заголовка разрешены строки прайса, но не захватываем следующую услугу.
      IF part ~ ' (contour lift|контур лифт) ' THEN
        in_contour := true;
        city := substring(part FROM (' ' || city_pattern || ' (?:contour lift|контур лифт) '));
      ELSIF NOT in_contour OR part !~ ('^ (?:(?:в|для|цена|стоимость|от|' || city_pattern || ') )*([0-9]{5,}|$)') THEN
        in_contour := false;
        CONTINUE;
      END IF;
      -- У ручного кода две пары, у готового ответа может остаться только сумма.
      FOR pair IN SELECT regexp_matches(part,
        ' (?:' || city_pattern || ' (?:цена |стоимость |от )?([0-9]{5,})|'
        || '([0-9]{5,})(?: (?:руб |р )?(?:в |для )?' || city_pattern || ')?)(?= )', 'g')
      LOOP
        price := coalesce(pair[2], pair[3])::numeric;
        city := coalesce(pair[1], pair[4], city);
        IF NOT coalesce(CASE WHEN city LIKE 'м%' THEN price = moscow
                             WHEN city LIKE 'к%' THEN price = kaspiysk
                             ELSE price IN (moscow, kaspiysk) END, false)
        THEN RETURN true; END IF;
        city := NULL;
      END LOOP;
      IF part !~ '[0-9]{5,}' THEN city := substring(part FROM (' ' || city_pattern || ' ')); END IF;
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
