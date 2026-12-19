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
  city_pattern constant text := '(москв[аеуы]|мск|каспийск[аеу]?)';
  thousand constant text := '(?:тыс(?:яч[аиу]?)?|т|к|k)';
  ruble constant text := '(?:руб(?:лей|ля|ль)?|р)';
  amount_pattern constant text := '(?:([0-9]+) *' || thousand || '(?: *' || ruble || ')?'
    || '|([0-9]+) *' || ruble || '|([0-9]{3,}))';
  tokens text[] := '{}';
  plain_price boolean := false;
  pending text[] := '{}';
  parts text[] := '{}';
  other_service boolean := false;
  i integer;
  city text;
  token text[];
  price numeric;
  moscow numeric;
  kaspiysk numeric;

  contour boolean := words LIKE '% contour lift %' OR words LIKE '% контур лифт %';
BEGIN
  IF tenant IS NULL OR message ~ '[{][^{}]*(цена|ЦЕНА|price|PRICE)' THEN RETURN true; END IF;
  IF topic_key = 'price_chin' AND (tenant = '00000000-0000-0000-0000-000000000001'
      OR NOT EXISTS (SELECT FROM ai.price_zones z WHERE z.company_id=tenant AND z.zone_key='chin' AND z.enabled))
  THEN RETURN true; END IF;
  IF contour THEN
    -- Компонент утверждённого комплекса не самостоятельное предложение.
    words := replace(words,' лл овал лица средней нижней трети и шеи ', ' ');
    SELECT z.price_moscow, z.price_kaspiysk INTO moscow, kaspiysk
      FROM ai.price_zones z WHERE z.company_id=tenant
       AND z.zone_key='contour_lift' AND z.enabled AND NOT z.by_weight;

    -- Склеиваем разряды до удаления пунктуации. ₽ сохраняем как единицу суммы.
    FOR part IN
      SELECT ai.reply_words(replace(fragment,'₽',' руб ')) FROM regexp_split_to_table(
        regexp_replace(message, '(?<![0-9])([0-9]{2,3})[ .,  \t]+([0-9]{3})(?![0-9])', '\1\2', 'g'),
        '[\r\n;/|•]+') fragment
    LOOP
      CONTINUE WHEN part = '  ';
      -- Название процедуры может быть подписью под прайсом. До неё копим
      -- строки, но не переносим цены из блока другой услуги.
      IF part ~ ' (contour lift|контур лифт) ' THEN
        -- Упоминание филиала в приветствии не подтверждает город цены.
        -- Без суммы учитываем только непосредственный заголовок города.
        IF array_to_string(pending, ' ') ~ '[0-9]| тыс| руб' THEN
          parts := parts || pending;
        ELSIF pending[cardinality(pending)] ~ ('^ (?:в |для )?' || city_pattern || ' $') THEN
          parts := array_append(parts, pending[cardinality(pending)]);
        END IF;
        pending := '{}';
        in_contour := true;
        other_service := false;
      ELSIF part ~ ' (руки|рук|холка|холки) ' OR EXISTS (
        SELECT FROM ai.price_zones z WHERE z.company_id=tenant AND z.zone_key <> 'contour_lift'
          AND length(ai.reply_words(z.title)) > 2 AND strpos(part,ai.reply_words(z.title)) > 0
      ) THEN
        pending := '{}';
        in_contour := false;
        -- Если сумма уже на строке услуги, следующая строка может
        -- начинать самостоятельный прайс перед подписью Contour Lift.
        other_service := part !~ (' ' || amount_pattern || '(?= )');
        CONTINUE;
      END IF;
      IF in_contour THEN
        parts := array_append(parts, part);
      ELSIF NOT other_service THEN
        pending := array_append(pending, part);
      ELSIF part ~ ('^ (?:в |для )?' || city_pattern || ' $') THEN
        pending := ARRAY[part];
      ELSE
        pending := '{}';
      END IF;
    END LOOP;
    FOREACH part IN ARRAY parts LOOP
      -- Без привязки к городу принимаем только формат самого шаблона, а не
      -- произвольную фразу с неизвестным городом и совпавшей суммой.
      IF part ~ '^ (contour lift|контур лифт) (лазерная липосакция средней нижней трети и шеи а также )?(morpheus 8 (и facetite )?)?[0-9]+ (руб(лей)? |р )?$' THEN
        plain_price := true;
      END IF;
      FOR token IN SELECT regexp_matches(part,
        ' (?:' || city_pattern || '|' || amount_pattern || '|(тыс(?:яч[аиу]?)?|руб(?:лей|ля|ль)?))(?= )', 'g')
      LOOP
        -- Денежная единица без разобранного числа не доказывает цену.
        IF token[5] IS NOT NULL THEN RETURN true; END IF;
        tokens := array_append(tokens, coalesce(token[1], token[2] || '000', token[3], token[4]));
      END LOOP;
    END LOOP;
    -- Одинарная цена без города допустима в отрендеренном шаблоне. Если город
    -- указан, каждая сумма требует своей пары в порядке текста, без догадок.
    IF cardinality(tokens) = 1 AND tokens[1] ~ '^[0-9]' THEN
      IF NOT plain_price OR NOT coalesce(tokens[1]::numeric IN (moscow, kaspiysk), false) THEN RETURN true; END IF;
    ELSIF EXISTS (SELECT FROM unnest(tokens) v WHERE v ~ '^[0-9]') THEN
      IF cardinality(tokens) % 2 <> 0 THEN RETURN true; END IF;
      FOR i IN 1..cardinality(tokens) BY 2 LOOP
        IF (tokens[i] ~ '^[0-9]') = (tokens[i+1] ~ '^[0-9]') THEN RETURN true; END IF;
        IF tokens[i] ~ '^[0-9]' THEN
          price := tokens[i]::numeric; city := tokens[i+1];
        ELSE
          city := tokens[i]; price := tokens[i+1]::numeric;
        END IF;
        IF NOT coalesce(price = CASE WHEN city LIKE 'м%' THEN moscow ELSE kaspiysk END, false)
        THEN RETURN true; END IF;
      END LOOP;
    END IF;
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
