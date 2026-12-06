-- Город принадлежит конкретному рабочему дню/записи, а не профилю мастера.
-- Старые строки остаются без города: угадывание испортило бы историю табеля.
ALTER TABLE salons.master_schedules
  ADD COLUMN city text NULL CHECK (city IS NULL OR city IN ('Москва', 'Каспийск'));
ALTER TABLE salons.assistant_assignments
  ADD COLUMN city text NULL CHECK (city IS NULL OR city IN ('Москва', 'Каспийск'));
ALTER TABLE bookings.bookings
  ADD COLUMN city text NULL CHECK (city IS NULL OR city IN ('Москва', 'Каспийск'));
ALTER TABLE bookings.time_blocks
  ADD COLUMN city text NULL CHECK (city IS NULL OR city IN ('Москва', 'Каспийск'));

CREATE INDEX idx_schedules_company_city_date ON salons.master_schedules(company_id, city, work_date);
CREATE INDEX idx_assist_company_city_date ON salons.assistant_assignments(company_id, city, work_date);
CREATE INDEX idx_bookings_company_city_starts ON bookings.bookings(company_id, city, starts_at);
CREATE INDEX idx_time_blocks_company_city_starts ON bookings.time_blocks(company_id, city, starts_at);

-- UNIQUE(master_id, work_date) и межгородские ограничения пересечений броней
-- сохраняются: город не должен разрешать двойную занятость одного человека.
