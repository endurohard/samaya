-- Города профиля — источник умолчания, не ограничение смен или записей.
-- NULL сохраняет явное legacy-состояние: город ещё не настроен.
ALTER TABLE salons.masters ADD COLUMN IF NOT EXISTS work_cities TEXT[];

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'salons.masters'::regclass AND conname = 'masters_work_cities_check'
  ) THEN
    ALTER TABLE salons.masters ADD CONSTRAINT masters_work_cities_check CHECK (
      work_cities IS NULL OR work_cities IN (
        ARRAY['Москва']::text[], ARRAY['Каспийск']::text[],
        ARRAY['Москва', 'Каспийск']::text[], ARRAY['Каспийск', 'Москва']::text[]
      )
    );
  END IF;
END $$;
