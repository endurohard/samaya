# Wiki Log

Append-only хронология. Новые записи снизу.

## [2026-04-25] bootstrap | Wiki initialized
- Создан скелет вики по паттерну Karpathy LLM Wiki (повторяет структуру из `~/work/food-flow/Wiki`).
- Файлы: `AGENTS.md`, `index.md`, `log.md`, `sources.md` + пустые `services/`, `concepts/`, `decisions/`.
- Конфиг Obsidian (`.obsidian/`) скопирован из food-flow.
- Источники: пока нет — проект samaya только инициализирован (только `.git`).
- Следующий шаг: первый ingest, как только в репо появится код/миграции/docs.

## [2026-04-25] redesign | Журнал записей — календарный grid в стиле dikidi
По запросу владельца «посмотри функционал и визуализацию в dikidi» — переделан главный экран админки. Раньше был плоский список записей; теперь — **календарный grid с колонками-мастерами и временной осью**, как у dikidi screenshot 1.

В шапке журнала добавлен переключатель `Календарь / Список` (pill-toggle, выбор сохраняется в localStorage). По умолчанию — календарь.

Календарный layout:
- Header: ось мастеров (avatar + имя), горизонтальный grid (60px time + N мастеров)
- Body: левая колонка — часовая ось (09:00–22:00, hardcoded для MVP), потом колонки мастеров с position:relative
- Каждая бронь — `<div class="cal-booking">` с absolute-позицией: `top = (start - 9:00) * 60px`, `height = duration_minutes * 1px`. 60px = 1 час.
- Цвет блока — из первой услуги бронирования (если у услуги есть `color`), иначе генерируется из service_id хеша. background = `color + '22'` (20% opacity), border-left = full color.
- Pending записи — dashed border + бейдж `NEW` сверху-справа.
- Completed — opacity 0.55.
- Каждый час — линия в grid; каждые 30 мин — половинная линия с opacity 0.4.
- Click по броне → alert со всеми деталями (имя, телефон, мастер, услуги, время, сумма, статус, заметки).
- Hover → нативный browser tooltip с тем же текстом.

Список (старый view) переименован в `Список`, скрыт по умолчанию, остаётся для bulk-действий cancel/complete.

Изменения:
- `index.html`: добавлен `<div class="cal-toggle">` и `<div id="journalCalendar" class="cal-container">`. Существующий `journalList` получил `hidden` атрибут.
- `app.js`: новые константы `CAL_START_HOUR=9`, `CAL_END_HOUR=22`, `CAL_PX_PER_MIN=1`. Новые функции `applyJournalMode()`, `renderCalendar()`. State `journalMode` персистится в localStorage.
- `style.css`: ~110 строк под `.cal-toggle`, `.cal-grid`, `.cal-master-head`, `.cal-time-axis`, `.cal-hour-label`, `.cal-master-col`, `.cal-hour-line`, `.cal-half-line`, `.cal-booking{,.pending,.done}`, `.cal-booking-badge`, адаптив до 800px (скрывает service-text).

E2E: рендерится корректно для текущих данных (1 мастер «Магомедова Наида», брони 25-29 апреля). Цветные блоки на правильных позициях по времени, бейдж NEW на pending-бронях.

## [2026-04-25] scaffold | inventory-service (Phase 0b) + автосписание + UI склада
**Phase 0b закрыт.** Реализована главная бизнес-фича владельца — поступление расходников и автосписание со склада по техкартам услуг. См. [[services/inventory-service]].

Стек тот же (Node 20 + TS commonjs + Express + pg + jose + zod + pino). Структура `src/routes/{products,suppliers,warehouses,receipts,stock,tech-cards}.ts` + `src/worker.ts`.

Миграция `database/migrations/004_inventory.sql` (схема `inventory`):
- 8 таблиц: products, warehouses (сид «Основной склад» детерминированный UUID), suppliers, supplier_invoices, stock_lots, stock_movements, tech_cards, tech_card_items.
- FIFO/FEFO партиальные индексы на `qty_remaining > 0`.
- **Главный constraint — UNIQUE `(company_id, source_type, source_id, product_id, lot_id) WHERE source_* IS NOT NULL`** на stock_movements: idempotency списания при retry событий.
- Partial UNIQUE на `tech_cards (is_active=TRUE)` per (company, service) — только одна активная версия.
- Partial UNIQUE на `warehouses (is_default=TRUE)` per company.
- Триггеры updated_at.

Worker автосписания (`src/worker.ts`) — фоновый поллинг каждые 10s в том же процессе:
1. `SELECT FOR UPDATE SKIP LOCKED` пачку неопубликованных `booking.completed` из `bookings.booking_events_outbox`.
2. Для каждого события: загрузить `booking_services`, для каждой услуги найти активную техкарту, FIFO-списать `tech_card_items`.
3. Атомарный декремент `UPDATE stock_lots SET qty_remaining = qty_remaining - X WHERE id = $1 AND qty_remaining >= X`.
4. INSERT `stock_movements` (тип consumption, source=booking). 23505 ловится как idempotency-retry — откат декремента, продолжение.
5. Если не хватило — virtual movement с notes='stock_insufficient' (компромиссный режим из ADR-002).
6. `UPDATE outbox SET published_at = NOW()` в той же транзакции.

E2E через `localhost:8010` — полный цикл проверен:
1. POST products → «Гель-проводник X» (мл) + «Простыня одноразовая» (шт)
2. POST suppliers → «ООО Чистовье»
3. POST receipts → 1000 мл @50₽ + 200 шт @30₽ → стоимость накладной 56000 ₽
4. GET products → остаток 1000 мл / 200 шт, средняя цена корректна
5. PUT tech-cards для «ЛЛ живота»: 50 мл геля + 1 простыня на услугу
6. POST bookings + complete booking
7. Wait 11s → worker обработал событие
8. GET products → **остаток 950 мл / 199 шт** ✓
9. GET stock/movements → 4 строки: 2 receipts + 2 consumptions с источником `booking`
10. Outbox event помечен `PUBLISHED`, последующие retry дают 23505 (no-op)

Подключение:
- Kong route `/api/inventory` → `inventory-service:3005` (reload kong)
- Контейнер `samaya-inventory-service` в compose, env: CONSUME_WORKER_ENABLED=true, INTERVAL=10000ms, BATCH=20.
- DEFAULT_WAREHOUSE_ID hardcoded в env как `11111111-…111` (детерминированный из миграции).

Frontend: новый view «Склад» (sidebar item теперь активный):
- Карточка «Расходники»: список с остатком (зелёный/жёлтый/красный по min_stock), counter, кнопки `+ Товар` и `+ Поступление`. Inline-форма поступления с repeated rows (продукт/кол-во/цена) и dropdown'ом поставщика.
- Карточка «Техкарты услуг»: список услуг с активной техкартой (или меткой «нет техкарты»), badges позиций. Кнопка `+ Техкарта` или `Изменить` per service → форма с repeated rows (продукт/qty_per_service).
- Карточка «Журнал движений»: последние 50 операций, цвет qty (зелёный приход / красный расход), source (запись/накладная/ручная).
- 50 строк CSS в style.css: stock-ok/low/empty, recipe-row grid, mov-in/out цвета.

Контейнер frontend пересобран. **Все 8 контейнеров healthy**: postgres, redis, kong, user-service, salon-service, booking-service, inventory-service, frontend.

**Закрыты обе фазы Phase 0a + 0b.** Готов MVP-каркас полнофункциональной платформы для бьюти-салона: auth + журнал + услуги + мастера + расписание + публичный виджет онлайн-записи + склад + автосписание по техкартам.

## [2026-04-25] scaffold | UI расписания мастеров (admin)
По запросу владельца «продолжаем поэтапно» — добавлена админская страница «График работы». Закрывает последний UI-кусок Phase 0a (раньше расписание выставлялось только через curl). Backend `salon-service` уже умел bulk-upsert через `PUT /api/salons/schedule/:masterId`.

В сайдбаре пункт «График работы» больше не disabled — активный view.

UI: master dropdown + date range (от-до, default = сегодня + 13 дней), список строк по дням. Каждая строка:
- дата (DD.MM (Дд)) — выходные дни (Сб/Вс) подсвечены красным фоном
- чекбокс «Выходной» (отключает поля времени)
- `<input type="time">` start — `<input type="time">` end
- метка справа: `✓` если сохранено, `●` (пульсирующий) если есть несохранённые изменения

Кнопки в шапке:
- `Шаблон 10–20` — заполняет 10:00-20:00 во всех ПУСТЫХ дняхне трогая уже заполненные)
- `Сохранить (N)` — N изменений, disabled если нет dirty-строк

Логика:
1. Load: `GET /api/salons/schedule/:masterId?from=&to=` → строит сетку всех дней в диапазоне (`buildScheduleItems`), отсутствующие в БД помечаются как пустые/dashed.
2. Edit: каждое изменение полей помечает `dirty=true`, ререндерит строку с маркером.
3. Save: фильтрует только dirty-строки + валидные (is_day_off OR start+end), отправляет `PUT items` bulk. Сервер делает `INSERT ... ON CONFLICT DO UPDATE` в одной транзакции.

После save — перезагружаем расписание из сервера, очищаем dirty.

Стили: `.sch-row` grid (110px дата + 130px чекбокс + 1fr time + 24px arrow + 1fr time + 24px mark), `.sch-row.weekend` (красный фон), `.sch-row.is-off` (полупрозрачный), `.sch-row.empty` (dashed border, серый фон). Адаптив до 700px — переход на 2 колонки.

Контейнер frontend пересобран. Все 7 контейнеров healthy. Phase 0a admin-функционал закрыт полностью: auth + журнал + услуги + мастера + график работы.

## [2026-04-25] scaffold | публичный виджет онлайн-записи
По адресу `http://localhost:3010/widget.html` поднят публичный виджет для клиентов салона (без auth). См. секцию «Публичный виджет» в [[services/frontend-service]].

Дизайн: одна страница, 5 секций, появляются последовательно по мере выбора. Sticky summary-карточка с тёмным градиентом снизу. Адаптив до 480px. Полностью переиспользует публичные эндпоинты [[services/salon-service]] и [[services/booking-service]].

Файлы:
- `services/frontend/public/widget.html` — структура, 5 шагов + summary + success.
- `services/frontend/public/widget.js` — state machine, обработка кликов, обновление summary, submit с обработкой `SLOT_TAKEN` (перезагрузка слотов).
- `services/frontend/public/widget.css` — отдельный стиль с префиксом `--w-*`, чтобы не конфликтовать с админским style.css.

API-флоу клиента (всё public, без bearer):
1. `GET /api/salons/public/services` → список услуг.
2. `GET /api/salons/public/masters` → список мастеров.
3. `GET /api/bookings/slots?master_id=&date=&service_ids=A,B` → доступные временные слоты (15 мин шаг).
4. `POST /api/bookings/public/create` → создание записи в статусе `pending`, source=`public_widget`.

E2E через `localhost:3010` (nginx → Kong → backends):
- /api/salons/public/services → 1 услуга
- /api/salons/public/masters → 1 мастер
- /api/bookings/slots на 28.04 → 33 слота (пустой день, 10:00-20:00, 120 мин услуга, 15 мин шаг — корректно)
- POST /api/bookings/public/create → 201, status `pending`.

Контейнер frontend пересобран. Все 7 контейнеров healthy.

## [2026-04-25] scaffold | booking-service (Phase 0a, сервис №3) + UI журнала
Реализован третий сервис: расчёт слотов, создание/отмена/завершение записей, outbox-события. См. [[services/booking-service]].

Стек тот же (Node 20 + TS commonjs + Express + pg + jose + zod + pino + helmet). Структура `src/routes/{bookings,slots,public}.ts` + общий `services.ts` (loader снапшотов услуг + assertMaster + toCompanyTime).

Миграция `database/migrations/003_bookings.sql` (схема `bookings`):
- `bookings` (UUID PK, master_id/client_* без FK, starts_at/ends_at TIMESTAMPTZ, status enum, total_price snapshot, source `admin|master|public_widget`, canceled_at/completed_at).
- **EXCLUDE USING gist** на пересечение `tstzrange(starts_at, ends_at)` per master — БД-уровневая защита от double-booking, atomic.
- `booking_services` (snapshot id+name+price+duration на момент создания).
- `booking_events_outbox` (event_type, booking_id, payload JSONB, published_at).
- `btree_gist` extension добавлена.

Применена `psql -f /migrations/003_bookings.sql` на работающую БД.

Архитектурные решения:
- **Cross-schema READ** из `salons.*` (услуги, мастера, расписание). В Phase 0a допустимо (single DB).
- **Snapshot услуг** в `booking_services` — изменение услуги в salon-service не ломает прошлые брони.
- **Outbox** в той же транзакции — at-least-once. Воркер-публишер — Phase 0b.
- **TZ через env** `COMPANY_TZ_OFFSET=+03:00` (Москва) для конвертации `(work_date, time)` → TIMESTAMPTZ.
- **Public endpoints** без auth: `GET /slots`, `POST /public/create` (статус pending для модерации).

Подключение:
- Kong route `/api/bookings` → `booking-service:3003` (reload Kong).
- Контейнер `samaya-booking-service` в compose, healthcheck на `/health`.

E2E через `localhost:8010`:
- 33 свободных слота на 25.04 (расписание 10:00-20:00, услуга 120 мин, шаг 15 мин — корректно).
- POST `/api/bookings` на 11:00 → 201, статус `confirmed`. После — 21 свободный слот (12 заблокированы из-за пересечения с 11:00-13:00 — корректно по математике [10:00-13:00) шаг 15 мин = 12 слотов).
- Дабл-букинг на 11:30 → **409 SLOT_TAKEN** (PostgreSQL exclusion code 23P01).
- Public endpoint `POST /api/bookings/public/create` без bearer → 201, статус `pending`, source `public_widget`.
- GET `/api/bookings?from=&to=` возвращает обе записи с услугами через json_agg.
- POST `/cancel` — отменяет, status='canceled', canceled_at + cancel_reason.
- После cancel слоты снова доступны (canceled не блокирует exclusion constraint — partial WHERE).
- Outbox: 3 события (`booking.created` x2 + `booking.canceled` x1) в `booking_events_outbox`, payload JSONB.

Frontend:
- В сайдбаре пункт «Журнал записей» больше не disabled — это активный view.
- Новый view `journal` с date-picker (default = сегодня), счётчиком, кнопкой `+ Запись`.
- Список записей: время (HH:MM – HH:MM из ISO с конвертацией в браузерный TZ), клиент + телефон, мастер + список услуг через запятую, статус-pill (5 цветов), цена, кнопки `Отменить`/`Завершить` для активных.
- Форма создания: master dropdown, datetime-local picker, телефон, имя, multi-checkbox для услуг (с длительностью и ценой), notes. Submit отправляет с offset `+03:00`. Ошибка SLOT_TAKEN показывается в alert.
- 4 новых статус-класса: `pill-warn` (pending), `pill-ok` (confirmed), `pill-mute` (completed/canceled), `pill-danger` (no_show).

Контейнер frontend пересобран. Все 7 контейнеров healthy.

## [2026-04-25] redesign | frontend visual — dikidi-style layout
По запросу владельца («посмотри как у нас в dikidi визуал тоже надо сделать нормальный») — полная переработка визуала фронта под образ dikidi.

Новая структура:
- **Тёмный сайдбар слева** (240px, sticky 100vh) с брендом, навигацией по модулям и user-mini внизу. SVG-иконки (heroicons-style outline). Активный пункт подсвечен. Disabled-пункты помечены pill'ом «ожидает X-service».
- **Светлая рабочая зона справа** (`#f4f5f8` фон, `#fff` карточки с тонкой тенью).
- **Top bar** с заголовком текущего view, бейджем «Тариф: PRO» и кнопкой `API лог` справа.
- **Views** переключаются по клику на пункт сайдбара: `profile` (auth-карточка → user-карточка с claims), `services`, `masters`, `placeholder` (для disabled-пунктов).
- **API-лог** перенесён в drawer внизу-справа, открывается по кнопке. Не загромождает интерфейс.
- **Цветовая схема**: акцент `#3b82f6` (blue), success `#22c55e`, warn `#f59e0b`, danger `#dc2626`, тёмный сайдбар `#14161c`.
- **Add-блоки** услуг/мастеров переехали из `<details>`-аккордеона на кнопку `+ Добавить` в шапке секции, разворачиваются как panel ниже.
- В сайдбаре отображены **все 11 модулей dikidi**: Профиль / Журнал / График / Клиенты / Услуги / Мастера / Продвижение / Сообщения / Зарплата / Продажи / Финансы / Склад / Настройки. Реализованы только Профиль/Услуги/Мастера, остальные disabled с pill-меткой.
- **`user-mini` в подвале сайдбара** — аватар + имя + роль, при логине; статус backend (точка + надпись) под ним.

Адаптив: при ≤900px сайдбар переезжает наверх (1-колоночный layout), формы становятся одноколоночными.

Backend и API не менялись. Контейнер frontend пересобран.

Все 6 контейнеров healthy.

## [2026-04-25] scaffold | salon-service (Phase 0a, сервис №2) + UI услуг/мастеров
Реализован второй сервис: категории, услуги, мастера, привязки и расписание. См. [[services/salon-service]].

Стек тот же, что в user-service (Node 20 + TS commonjs + Express + pg + jose + zod + pino + helmet). Структура `src/routes/{categories,services,masters,schedule,public}.ts`, общие middleware (`authenticate`, `requireRole`, `errorHandler`).

Миграция `database/migrations/002_salons.sql` (схема `salons`):
- `service_categories` (UNIQUE per company),
- `services` (price NUMERIC, duration_minutes, color, **tech_card_id** nullable для Phase 0b, is_active soft-delete),
- `masters` (user_id nullable, partial UNIQUE per company где user_id IS NOT NULL),
- `master_services` (composite PK + optional custom price/duration per-master),
- `master_schedules` (1 интервал в день, CHECK гарантирует консистентность is_day_off ⟺ start/end NULL).

Применена на работающую БД через `psql -f /migrations/002_salons.sql` (init-script авто-применяется только при первой инициализации тома).

Архитектурные решения:
- **company_id из JWT, не из body** — multi-tenant guard на каждом запросе.
- **RBAC** через `requireRole(['owner','admin'])` для мутаций. Чтения — любая аутентифицированная роль.
- **Soft-delete** через `is_active = FALSE` (бронирования сохраняют ссылку).
- **Cross-schema FK не используем**: `masters.user_id` без FK на `users.users` — DDD-границы между сервисами.
- **Schedule bulk upsert** одной транзакцией с проверкой мастера в этой же транзакции, `INSERT ... ON CONFLICT (master_id, work_date) DO UPDATE`.
- **Master/service assignment** — replace-семантика PUT, проверка `company_id` всех service_ids в одной транзакции (защита от cross-tenant манипуляций).

Подключение в инфру:
- В `kong/kong.yml` добавлен сервис `salon-service` с маршрутом `/api/salons` (`strip_path: false`). Kong перезагружен (`docker compose restart kong`), `/services` и `/routes` теперь содержат `user-service` + `salon-service`.
- В `docker-compose.yml` добавлен контейнер `samaya-salon-service` (3002 expose only, healthcheck на `/health`).

E2E через `localhost:8010`:
- Owner → создал категорию `Косметология`, услугу `ЛЛ живота` (450 000 ₽, 120 мин, color `#a78bfa`).
- Зарегистрирован user-master `master.naida@samaya.test`, создан master-профиль «Магомедова Наида» с user_id привязкой.
- Услуга назначена мастеру (PUT `/masters/:id/services`).
- Расписание: 3 рабочих дня (10:00–20:00) + 1 выходной — все 4 строки на месте при чтении.
- Public endpoints `/api/salons/public/services` и `/.../masters` без bearer — отдают только `is_active=true`.
- RBAC: client получает 403 на POST `/services`, owner проходит — корректно.

Frontend (`services/frontend/`):
- `index.html`: добавлены 2 секции `data-card` — «Услуги» и «Мастера», скрыты пока user не залогинен. Каждая содержит `<details>` с inline-формой создания.
- `app.js`: после успешного auth подгружает `/api/salons/services` и `/api/salons/masters`, рендерит списки. Услуги — цветная точка + название + категория + price · duration. Мастера — мини-аватар + имя + специализация + бейджи назначенных услуг (резолвятся по svcMap из cachedServices). Inline-формы скрываются для не-owner/admin (`applyRoleVisibility(role)`).
- `style.css`: новые классы `.data-card`, `.data-list`, `.row-item`, `.dot-color`, `.user-avatar.small`, `.badge`, `.empty`, `.add-block`, `.form-grid`.

Контейнер frontend пересобран (`docker compose build frontend-service`).

Все 6 контейнеров healthy: postgres + redis + kong + user-service + salon-service + frontend.

Открытые ограничения зафиксированы в [[services/salon-service#Известные ограничения Phase 0a]] (1 интервал в день, нет UI для расписания и категорий, custom_price/duration в БД но не в UI, мастера пока без user-привязки на фронте).

Следующие шаги (порядок предлагается обсудить): UI для редактирования расписания мастеров (grid как в dikidi) → `booking-service` (слоты + создание/отмена записей) → `client-service` или сразу Phase 0b inventory.

## [2026-04-25] scaffold | frontend-service (admin SPA, минимум)
Поднят простой admin-UI для визуализации auth-флоу и статуса инфры. См. [[services/frontend-service]].

Стек: nginx:1.27-alpine + vanilla HTML/JS/CSS. Без React/Vite — toolchain не тащим, переезд на нормальный SPA будет в Phase 0a iteration или Phase 1.

Что в карточках:
- Header со статусом backend (зелёная точка = OK), пробинг каждые 10s через `GET /api/auth/me` (без bearer → 401 = сервис жив).
- Auth-card с табами Войти/Регистрация, поле принимает email **или** телефон (детект по `@`). После логина — аватар (генерируется по user_id), имя, claims JWT (sub/company_id/role/exp), кнопки `Обновить токены` (полный refresh-флоу с ротацией) и `Выйти`.
- 4 placeholder-карточки модулей (Журнал/График/Клиенты/Склад) с pill-статусом «ожидает X-service» — заполнятся по мере подключения.
- API-лог внизу: live-журнал HTTP-запросов с timestamp, методом, путём, статусом.

nginx-конфиг: `location /api/ → proxy_pass http://kong:8000` (фронт обращается same-origin, без CORS-проблем). SPA fallback `try_files $uri $uri/ /index.html`. `Cache-Control: no-cache` на html/css/js (dev).

Хост-порт: `FRONTEND_PORT=3010` (3000 был занят на хосте). Открыть `http://localhost:3010`.

`localStorage` хранит `access_token`, `refresh_token`, `user`. Cookie/HttpOnly — позже (нужен HTTPS + CSRF).

Контейнер `samaya-frontend` подключён в `docker-compose.yml` (`depends_on: kong`).

Проверено:
- `GET /` → 200, отдаёт `index.html` (5043 bytes).
- `GET /api/auth/me` через nginx → 401 `missing bearer token` (полный путь nginx → kong → user-service → postgres работает).
- `POST /api/auth/register` через nginx → 201 + JWT (создан второй юзер `admin@samaya.test`).

Все 5 контейнеров healthy: postgres, redis, kong, user-service, frontend.

## [2026-04-25] scaffold | user-service (Phase 0a, сервис №1)
Реализован первый сервис: auth + пользователи + компании. См. [[services/user-service]].

Стек: Node 20 + TypeScript (CommonJS) + Express + pg + bcryptjs + jose + zod + pino + helmet + vitest. Dockerfile multi-stage (deps → builder → runtime), USER node, tini как ENTRYPOINT.

Миграция `database/migrations/001_users.sql` (схема `users`):
- `companies` (UUID PK, CITEXT slug UNIQUE, сид `00000000-…001 = samaya`),
- `users` (UUID, company_id FK, email/phone (CITEXT/TEXT, partial unique по company), password_hash, role CHECK in {owner,admin,master,client}, is_active),
- `refresh_tokens` (UUID, token_hash UNIQUE — SHA256 hex; expires_at, revoked_at, ip, user_agent),
- триггеры updated_at.

Реализованные правила корректности:
- **JWT secret fail-hard в production** (`src/config.ts`): дефолт из `.env.example` падает на старте.
- **Refresh rotation с защитой от replay**: `SELECT ... FOR UPDATE OF rt` + revoke в одной транзакции. Подтверждено E2E — повторное использование токена → 401 `REFRESH_REVOKED`.
- **Multi-tenant с первого дня**: `company_id` в JWT-claims, во всех таблицах, partial unique индексы по `(company_id, email)` и `(company_id, phone)`.
- **`SET search_path TO users, public`** на connect (public для citext/uuid-ossp).
- **`trust proxy = true`** (за Kong'ом).

Подключение в инфру:
- В `kong/kong.yml` добавлен сервис `user-service` с маршрутом `/api/auth` (strip_path: false).
- В `docker-compose.yml` добавлен контейнер `samaya-user-service` (порт 3001 expose only) с healthcheck на `/health`.
- В `.env`/`.env.example` `DEFAULT_COMPANY_ID` сменён с `1` на UUID `00000000-0000-0000-0000-000000000001`.

Ошибка по пути и фикс: первая попытка миграции упала — `type "citext" does not exist`. Причина: `SET search_path TO users` (без `public`) делал extension `citext` невидимым. Исправлено `SET search_path TO users, public`.

E2E-проверка через Kong (`localhost:8010`):
- `POST /api/auth/register` → 201 + tokens
- `POST /api/auth/login` → 200 + tokens
- `GET /api/auth/me` (bearer) → 200 + claims (sub, company_id, role)
- `GET /api/auth/me` без токена → 401 `missing bearer token`
- `POST /api/auth/refresh` → 200 + новые токены
- replay того же refresh → 401 `REFRESH_REVOKED`
- неверный пароль → 401 `INVALID_CREDENTIALS`
- дубль регистрации → 409 `USER_EXISTS`

Все 4 контейнера (postgres + redis + kong + user-service) `healthy`.

Открытые ограничения Phase 0 (зафиксированы в [[services/user-service#Известные ограничения Phase 0]]): нет recovery, lockout, audit-лога; `/register` пока публичный.

Следующий сервис: `salon-service` (компания, услуги, мастера, расписание).

## [2026-04-25] verify | Phase 0a infra — стартует и healthy
`docker compose up -d postgres redis kong` — все три контейнера healthy.
- Postgres: схемы `users`/`salons`/`bookings`/`clients`/`inventory` созданы init-скриптом, расширения uuid-ossp/pg_trgm/citext подгружены.
- Redis: `PING → PONG`.
- Kong: admin `/status` отвечает; proxy возвращает 404 на `/` (ожидаемо — `routes: []`).

Правки во время bring-up:
- Убран `version: '3.9'` из `docker-compose.yml` (obsolete).
- Снят `ports: 5432:5432` у postgres — на хосте 5432 занят food-flow Postgres. Сервисы samaya достучатся через docker network `postgres:5432`. Для доступа psql из хоста — `docker-compose.override.yml` с `ports: ["5433:5432"]` (не коммитить).
- Хост-порты Kong: `8000/8001` → **`8010/8011`** (food-flow Kong держит 8000/8001). Записано в `.env.example`.

## [2026-04-25] scaffold | Phase 0a — infra layer
По одобрению владельца ("ок") принят набор дефолтов и создан инфра-скелет проекта:
- `docker-compose.yml` — postgres-16-alpine + redis-7-alpine + kong:3.5 (DB-less). Сервисы (user/salon/booking/client/frontend, inventory) добавляются по мере готовности.
- `.env.example` — переменные (POSTGRES_*, JWT_SECRET, KONG_*, DEFAULT_COMPANY_*); `.env` в `.gitignore`.
- `kong/kong.yml` — пустые services/routes + plugins CORS и rate-limit (600/min).
- `database/init/01-create-schemas.sql` — схемы `users`, `salons`, `bookings`, `clients`, `inventory` + extensions uuid-ossp/pg_trgm/citext.
- `database/init/03-run-migrations.sh` — авто-применение `*.sql` из `/migrations/` при первом старте.
- `README.md` — стартовая точка, quickstart, ссылки в Wiki.
- `.gitignore` — node_modules, .env, .DS_Store, `.local/`, `Wiki/.obsidian/workspace*.json`.

Дефолты по открытым вопросам ADR-001/ADR-002:
- single-tenant (но `company_id` везде с первого дня — multi-tenant-ready);
- Phase 0 двухэтапная (0a без inventory → 0b с inventory);
- один склад в 0b;
- при недостаче расходника — списываем сколько есть + ставим флаг (не блокируем complete);
- WhatsApp/нотификации — Phase 1+;
- деплой — локальный docker-compose; язык UI — только русский в Phase 0.

Следующий шаг (после go от владельца): scaffold `services/user-service` (auth + JWT с fail-hard guard, миграция `001_users.sql`).

## [2026-04-25] requirement | inventory + tech-cards must be in MVP
Владелец явно потребовал учёт расходников и автосписание по техкартам уже в Phase 0:
> "нужно настроить поступление расходников на склад и добавлять расход к услугам, чтоб сверять остатки"

Создан концепт [[concepts/inventory-tech-cards]] (модель: products, stock_lots FIFO, stock_movements, tech_cards с версионированием, warehouses, supplier_invoices, inventory_counts; правила корректности — атомарное списание с guard, outbox для `booking.completed`, идемпотентность, FEFO для срока годности).

Принят ADR-002 [[decisions/2026-04-25-inventory-in-mvp]]: добавляем `inventory-service` (порт 3005) в Phase 0; в `salon-service.services` появляется `tech_card_id`; в `booking-service` outbox-таблица и публикация `booking.completed` с первого дня.

Предложена альтернатива — двухэтапная Phase 0 (0a без inventory, 0b с ним) ради более раннего демо. Финальное решение за владельцем.

Открытые вопросы для владельца зафиксированы в ADR-002.

## [2026-04-25] ingest | dikidi.ru UI (12 скриншотов компании Samaya)
Владелец предоставил доступ к dikidi-аккаунту салона Samaya (ID 1674757, тариф PRO) через скриншоты. Извлечены факты:
- Полная карта 11 модулей dikidi → [[concepts/dikidi-feature-map]]: журнал записей, график работы, клиенты (с подразделами список/возвращаемость/бонусы/рассылки/звонки/сертификаты/чаевые/отзывы/штрафы), продвижение, сообщения, зарплата (расчёт + взаиморасчёты + начисления + схемы), продажи, финансы (доходы/расходы + счета/кассы + эквайринг + контрагенты + кассовые операции), товары (список + движения + склады + поставщики), настройки, тарифный план.
- Внешние интеграции: WhatsApp Business (рассылки), онлайн-касса 54-ФЗ, эквайринг, телефония, мобильное приложение салона.
- Бизнес-факты Samaya: косметологический салон, 12 сотрудников, 6963 клиента, оборот ~880k ₽/день, остатки ~240M ₽.
- Принят ADR-001 о scope MVP → [[decisions/2026-04-25-mvp-scope]]: Phase 0 = booking-only (4 сервиса: user/salon/booking/client + frontend), всё остальное (финансы, продажи, зарплата, склад, рассылки, бонусы) отложено в Phase 1+.
- Учтены архитектурные грабли food-flow: JWT fail-hard, multi-tenant с первого дня, `SELECT FOR UPDATE` на бронирование, тесты с первого дня, outbox для событий.
- Ингестов из репо samaya пока нет — кода нет, ждём go от владельца на скаффолдинг.

## [2026-04-25] feature | client-service + раздел «Клиенты → Список клиентов»
Реализован Phase 0a модуль клиентов как реплика DIKIDI-экрана.
- Миграция `005_clients.sql`: `clients.clients` — phone (CITEXT, UNIQUE per company), full_name, birthday, gender, email, comment, source, avatar_color, bonus_balance, is_blocked, is_deleted; trgm-индексы на full_name/phone, partial-индексы на active/blocked, триггер updated_at.
- Сервис `client-service:3004`: CRUD + сегментация на лету. Сегмент считается одним SQL-выражением `SEGMENT_EXPR` на CTE из `bookings.bookings`, связь `(company_id, client_id) OR (company_id, client_phone)`. Endpoint `/api/clients?segment=&search=&limit=&offset=`, `/api/clients/segments` (счётчики), `GET/POST/PUT/DELETE /:id`, `POST /:id/restore`.
- Сегменты повторяют DIKIDI: `regular`/`sleeping`/`missing`/`new`/`never`/`blocked`/`deleted`. Параметры в env: `CLIENT_REGULAR_DAYS=90`, `CLIENT_REGULAR_VISITS=2`, `CLIENT_SLEEPING_DAYS=90`, `CLIENT_MISSING_DAYS=180`, `CLIENT_NEW_PERIOD_DAYS=7`.
- Kong-route `/api/clients` → `client-service:3004`, добавлен в `kong/kong.yml` и `docker-compose.yml`.
- Frontend: новый view `clients` с sub-nav (Список клиентов / Возвращаемость / Бонусная программа / ... — последние disabled `data-pending="P1"`), toolbar с поиском + кнопкой «Добавить нового клиента» + меню «Экспорт в CSV», грид-таблица с аватаром (буква на цветном круге + цветная точка-сегмент), правый сайдбар категорий со счётчиками, модалка create/edit/soft-delete. CSV-экспорт текущей страницы на клиенте.
- Пойманные грабли:
  - `pg-promise` Parse падал «could not determine data type of parameter $2» при `($2::int || ' days')::interval`. Заменил на `CAST($N AS interval)` + передаю строки `'90 days'`. Дополнительно — count-запрос для `segment=all` не использовал $2..$5 в WHERE, добавил тривиальное `AND (SEGMENT_EXPR) IS NOT NULL`, чтобы все параметры получили контекст типа.
- Принят ADR-003 → [[decisions/2026-04-25-clients-segments-in-mvp]]: сегменты на лету (без matview), связи без FK (schema-per-service), сайдбар-модули (RFM/бонусы/рассылки/звонки) явно отложены в Phase 1.
- Тестовый сид: 27 клиентов из существующих bookings + 4 ручных; разброс по сегментам regular=21, sleeping=1, missing=1, never=2, new=1, blocked=1.


## [2026-04-26] refine | Журнал записей — period-pills, фильтры и donut-аналитика для Список-режима
По запросу владельца «доработать наше переключение в журнале» (опция 3 + DIKIDI-style фильтры + диаграммы в режиме Список). См. [[services/frontend-service]].

**Toolbar — period pills**:
- Заглушка-дропдаун «Все элементы 5 ▾» удалена (`index.html:402-406` была мёртвой).
- На её место — pill-группа `Сегодня / Завтра / Неделя / Месяц` (`.journal-period`, `index.html:402-407`).
- State `journalPeriod ∈ {day, week, month}` персистится в localStorage. Якорь — существующий `els.journalDate.value`.
- `getJournalRange()` (`app.js:267-285`) считает `{from, to}`: day → один день, week → пн-вс, month → 1-е-последнее.
- Активная подсветка пилюли через `updateJournalPeriodActive()`: «Сегодня» когда day+today, «Завтра» когда day+today+1, «Неделя»/«Месяц» — по period.
- Стрелки вперёд/назад теперь шагают единицами периода (`shiftJournalDate(±1)` → ±1 день / ±7 / ±1 месяц).
- `loadBookings` теперь использует range (`?from=&to=`) — backend уже умеет (`booking-service/src/routes/bookings.ts:12-24`, EXCLUDE-constraint от пересечений по-прежнему работает).

**Фильтры (только Список-режим)** — `.journal-filters-panel` (`index.html:464-512`):
- 8 контролов в 2 ряда как у DIKIDI: Рабочее время (P1, disabled), Сотрудники, Статус, Источник, Тип записи (P1), Автор записи (P1), Клиент (search), Аноним (checkbox), «Сбросить всё».
- Реальные фильтры — Сотрудник (master_id), Статус (`bookings.status` enum), Источник (`bookings.source`), Клиент (substring по name/phone), Аноним (без phone).
- `getFilteredBookings()` фильтрует client-side из `cachedBookings`. Источник заполняется уникальными значениями из ответа.
- В range-режимах (week/month) каждая строка списка получает префикс-дату «26 апреля» через `MONTHS_RU_GENITIVE` (общий с миникалендарём).

**Diagrams (Список-режим)** — `.journal-charts` (`index.html:516-548`):
- 4 SVG-donut'а в grid 4×1 (на узких экранах 2×2): Топ 5 сотрудников / Топ 5 услуг / Источники / Типы записей.
- Аггрегация — `aggregateTop()` + палитра `CHART_PALETTE` (6 цветов). >5 элементов → «Остальные».
- Топ 5 сотрудников: count per `master_id`. Топ 5 услуг: count per `b.services[].service_id` (плоский разворот). Источники: count per `b.source`. Типы записей: заглушка «Phase 1» (нет данных в схеме).
- Donut: stroke-dasharray на CSS-circle, центр — текст-total. Легенда — UL с цветной точкой + label + value (моноширинная цифра).

**Поломки/мелочи**:
- Коллизия с `MONTH_GENITIVE` — переиспользую существующий `MONTHS_RU_GENITIVE` и `WEEKDAYS_RU` (`app.js:222-226`), новый только `MONTH_NOM` (для «Апрель 2026» в month-режиме).
- `applyJournalMode()` теперь скрывает/показывает не только `journalCalendar`/`journalList`, но и `journalFiltersPanel`/`journalCharts` парой.
- Cal-toggle handler теперь зовёт `renderJournal()` вместо чистого `applyJournalMode()` — иначе при переключении на Список диаграммы оставались пустыми.
- Перед этим — отдельный фикс модалки: `[hidden]` атрибут не работал из-за `.modal { display: flex }` (тот же класс, но позже по source order). Добавлено `.modal[hidden], .modal-backdrop[hidden] { display: none }`. Также `.view-clients` без `.active` прокидывался поверх Профиля — поправлено по аналогии с `.view-journal.active`.

E2E проверки (рукой через UI после `docker compose up -d --build frontend-service`):
- Сегодня/Завтра pill переключают на нужную дату, остальные pill переключают период.
- Стрелки в day-режиме сдвигают на день, в week — на неделю, в month — на месяц.
- В режиме Список фильтры применяются мгновенно, «Сбросить всё» очищает.
- Диаграммы пересчитываются на каждом изменении фильтра.

## [2026-04-26] ingest | DIKIDI deep-analysis screenshots + extraction artifacts → [[concepts/dikidi-screenshots-index]], [[concepts/dikidi-finance]], [[concepts/dikidi-extraction-attempts]], [[concepts/dikidi-feature-map]] extended
Консолидированы все артефакты двухдневного исследования DIKIDI Business в Wiki:
- **NEW** [[concepts/dikidi-screenshots-index]] — каталог 54 скриншотов (`/tmp/dikidi_screenshots/` — 23, `/tmp/dikidi_screenshots2/` — 31) с одной строкой описания и привязкой к модулю; группировка по модулям samaya для быстрой навигации.
- **NEW** [[concepts/dikidi-finance]] — детальный разбор Финансов под предстоящую реализацию: 5 sub-tab (Доходы и расходы / Счета и кассы / Эквайринг / Контрагенты / Кассовые операции), 5 модалок операций (+ 2 справочные), реальные остатки 3 счетов Samaya, KPI-структура, period-pills, рекомендации по MVP-scope для finance-service.
- **NEW** [[concepts/dikidi-extraction-attempts]] — постмортем скрапинга: bot-protection (`js-challenge-script`), login-флоу через `sw.auth.modal()` с Bulgaria-default + cookie-overlay, 59 итераций Playwright-скриптов в `/tmp/dikidi_*.js`, объяснение 3520-байтных placeholder-бандлов и VK.ru вызовов (VK Retargeting pixel `VK-RTRG-467097-hSv3t`). Вывод: скриншоты — единственный надёжный артефакт; пересъёмка — через реальный Chrome с auth cookies.
- **EXTEND** [[concepts/dikidi-feature-map]] — добавлены секции «Финансы (детально)» с реальными счетами Samaya и cross-link на [[concepts/dikidi-finance]], «Зарплата (детально)» с описанием 4 sub-tab (Расчёт зарплаты / Взаиморасчёты / Начисления / Схемы расчёта).
- **UPDATE** [[index]] — 3 новых страницы в Concepts.
- **UPDATE** [[sources]] — добавлены строки для `/tmp/dikidi_screenshots*/` и `/tmp/dikidi_full/` + `/tmp/dikidi_forms*/` + 59 `dikidi_*.js`.

## [2026-04-26] ingest | DIKIDI screenshots → Wiki/attachments/ + inline embeds в [[concepts/dikidi-screenshots-index]]
Все 54 скриншота скопированы из `/tmp/dikidi_screenshots*/` в `Wiki/attachments/dikidi/pass1/` (23 файла, 4.2MB) и `Wiki/attachments/dikidi/pass2/` (31 файл, 4.4MB), итого 8.5MB внутри вики (т.е. зафиксированы в репо, не зависят от живучести `/tmp`). [[concepts/dikidi-screenshots-index]] переписан с использованием Obsidian-синтаксиса `![[attachments/dikidi/passN/файл.png|180]]` — теперь каждая строка таблицы имеет inline-превью 180px. [[sources]] обновлён — путь `/tmp/dikidi_screenshots*/` заменён на `Wiki/attachments/dikidi/pass{1,2}/`.

## [2026-04-27] ingest | DIKIDI pass3 — оставшиеся модалки и sub-tabs → `Wiki/attachments/dikidi/pass3/`
Добавлены 34 скриншота (~7MB) — модалки и sub-pages, которых не было в pass1/2. Использованы 2 Playwright-скрипта: `/tmp/dikidi_screens3.js` (URL-based, 26 валидных + 15 404-страниц), `/tmp/dikidi_screens4.js` (click-based, 8 валидных). Покрыто:
- Журнал «+ Запись» modal
- Услуги: list + Add modal + Category modal
- Клиенты sub-tabs (5 из 8): Рассылка/Звонки/Сертификаты/Чаевые/Отзывы/Штрафы + create-mailing modal
- Продажи: list + Sale Wizard step1
- Товары: list + Add modal + Receipt modal + Movements/Warehouses/Suppliers (через sidebar nav)
- Зарплата: + Schema modal (видно 3 radio типа)
- Настройки: Уведомления / Платежи / Шаблоны (профиль/доступ — 404)
- Сообщения: list + thread (URL `/owner/chat/`, не `/messages/` — ключевая находка)
- Продвижение, Тарифный план, Центр поддержки

Не сняты (нужен ручной обход): Возвращаемость, Бонусная программа (табы внутри /clients/, не URL); Профиль компании, Виджет, Доступ/Роли, Интеграции (sub-URL'ы возвращают 404 без активного клика); Финансы filter drawer (cookie overlay).

[[concepts/dikidi-screenshots-index]] расширен новой секцией Pass 3 + обновлена таблица группировки. [[sources]] обновлён.

## [2026-04-27] ingest | DIKIDI pass5 — 3 эталонных скрина (sidebar/subnav/Sale Wizard)
Pass 5 (`/tmp/dikidi_screens5.js`) — focused click-inside-page navigation. Большинство кликов («Возвращаемость», «Бонусная программа», «Настройки → Профиль», «Добавить сотрудника») не сработали из-за DIKIDI's collapsed sidebar в новой UI. Но 3 скриншота попали в десятку:
- `journal_full_sidebar.png` — **полный левый сайдбар DIKIDI** (12 пунктов меню, видно реальную структуру навигации)
- `clients_full_subnav.png` — **полный sub-nav Клиентов** (9 табов слева видны как пункты, плюс правый сайдбар сегментов с реальными цифрами Samaya: VIP 247, Спящие 1058)
- `sale_wizard_modal.png` — **модалка «Оформить продажу»** (Sale Wizard с табами Услуги/Товары/Сертификаты, грид строкой исполнитель/услуги/материалы/цена/скидка/итого, кнопками «Перейти к оплате» / «Сохранить») — этот скрин был holy grail для будущего Sales-модуля samaya.

Итого pass3 = 37 PNG (~8.1MB). Total Wiki: 91 скриншот, ~16MB.

## [2026-04-27] ingest | DIKIDI pass6+7 — sub-tabs клиентов + правильный URL финансов
**Pass 6** (`/tmp/dikidi_screens6.js`) — click-by-text без фильтра по координатам. Получил 7 sub-tabs Клиентов: Возвращаемость, Бонусная программа, Рассылка, Звонки, Чаевые, Отзывы, Штрафы (Сертификаты не нашёл). Также захватил детальную карточку клиента.

**Pass 7** (`/tmp/dikidi_screens7.js`) — пользователь подсказал правильный URL: `/owner/biz_cashflow/` (не `/owner/cashflow/`). Это исправило главную дыру в pass1/2/3 — Финансы теперь сняты ПОЛНОСТЬЮ:
- Доходы и Расходы — эталонный layout (4 KPI с donut'ами, period pills, все кнопки)
- Счета и кассы — реальные остатки Samaya (0.45 / 38М / 203М)
- Эквайринг — настройки POS
- Контрагенты — список + детальная карточка
- Кассовые операции — 54-ФЗ

Также pass7 спекулятивно тестировал `biz_*` префикс для других секций (settings/promotions/messages/sales/products/etc) — большинство 404'нулись (`biz_*` есть только у финансов). Несколько работающих: `biz_journal`, `biz_clients`, `biz_salary` — это редиректы на основной URL, дубли с pass1/2.

Итого pass3 = 50 PNG (~11MB). Total Wiki: 104 скриншота, ~20MB.

## [2026-04-27] ingest | DIKIDI pass8+9 — DOM URL discovery + 29 финальных скринов
**Pass 8** (`/tmp/dikidi_screens8.js`) — DOM-дамп всех `<a href="/owner/...">` с авторизованного DIKIDI. Получил полную карту 50+ URL'ов: `/owner/retention/`, `/owner/bonuses/`, `/owner/ats/`, `/owner/payroll/`, `/owner/salaryMutualSettlements/`, `/owner/salarySheets/`, `/owner/salarySchemes/`, `/owner/profile/`, `/owner/masters/`, `/owner/propertiesOfOnlineRecord/`, `/owner/permissions/`, `/owner/integration/type/`, `/owner/acquiring/`, `/owner/cashequipment/` и т.д. Сохранено в `/tmp/dikidi_owner_urls.json`. Это сняло главную проблему всех предыдущих passes — угадывание URL'ов.

**Pass 9** (`/tmp/dikidi_screens9.js`) — точечный обход 29 настоящих URL'ов. **ВСЕ 29 валидные** (>50KB), без 404. Покрыто:
- Клиенты sub-tabs (4): Возвращаемость, Бонусы, Звонки (ATS), Сертификаты
- Зарплата sub-tabs (4): Расчёт, Взаиморасчёты, Начисления, Схемы
- Финансы (4): Кассы, Эквайринг, Контрагенты, Кассовые операции — все по правильным URL
- Настройки (9): **Профиль компании, Виджет онлайн-записи, Доступ/Роли, Интеграции, Лицевой счёт, Оповещения, Ресурсы** + Услуги/Сотрудники
- Аналитика продаж, Движения товаров, Склады
- Продвижение: Акции (1.2MB!), Премиум, Реферальная программа
- Журнал групповых записей, Статистика уведомлений

Итого pass3 = 79 PNG (~17MB). **Total Wiki: 133 скриншота, ~27MB.**

Закрыты все «дыры» из предыдущих passes: Профиль компании, Виджет, Доступ, Интеграции, Возвращаемость, Бонусная программа, Звонки, Сертификаты, все зарплатные sub-tabs, Аналитика, Реферальная программа.

## [2026-04-27] ingest | DIKIDI pass12 — Locator API пробил клики на строки
**Pass 12** (`/tmp/dikidi_screens12.js`) — переход с `el.click()` через `evaluate` на Playwright `locator.first().click()` который симулирует реальные mouse-события. Это пробило DIKIDI's JS click handlers. Захвачены **edit-модалки** которые во всех предыдущих passes 4-11 не открывались:

- **Карточка сотрудника со всеми 7 табами** (Профиль/График/Онлайн-запись/Услуги/Схемы ЗП/Доступ/Фото работ/Оповещения) — главный артефакт для samaya реализации Sprint
- Модалка редактирования услуги
- Карточка клиента (детальная)
- Sale Wizard расширенный вид

Не сняли (мало записей в today): booking detail card.

Итого pass3 = 103 PNG (~31MB). **Total Wiki: 157 скринов, ~31MB.**

## [2026-04-27] ingest | DIKIDI manual capture — 15 эталонных скринов от пользователя
Пользователь вручную (Cmd+Shift+4) снял 15 экранов в реальном Chrome — то что Playwright не пробил из-за DIKIDI's send-message-modal перехватывающей pointer-events:

**Карточка сотрудника-врача — все 8 табов** (Балакеримова Зухра):
- Профиль / График / Онлайн-запись / Услуги / Схемы ЗП / Доступ / Фото работ / Оповещения

**Booking detail modal** «Изменение записи»: услуги-таблица, клиент с историей, источник, цвет записи, итого/оплачено/долг, 4 кнопки (Перейти к продаже / Отменить / Повторить / Сохранить).

**Продажи** — 6 скринов: KPI оборот/себестоимость/прибыль×4 периода (Сегодня/Неделя/Месяц/Год) + раскрытая строка с детализацией (Услуги/Сотрудник/Расходы/Зарплата/Прибыль).

Реальные числа Samaya за год: оборот **101 409 401₽**, прибыль **100 401 070.80₽** (99.01% маржа — DIKIDI считает прибыль = оборот − себестоимость, не учитывая зарплаты + аренду).

Итого pass3 = 120 PNG (~50MB). **Total Wiki: 174 скрина, ~50MB.**

## [2026-06-06] hardening | Production-readiness pass (безопасность + надёжность + БД)
Подготовка к запуску с реальными клиентами. См. [[index]], `docs/DEPLOYMENT.md`.

**Безопасность:**
- SQL: параметризован `LIMIT` в booking-service (был string-interpolation).
- whatsapp-service: добавлен auth (`src/auth.js`) — internal-token для service-to-service + JWT админа для QR/restart. Раньше `/send`,`/broadcast`,`/restart` были открыты.
- Kong: per-route rate-limiting — `/api/auth/login` 10/мин, `/api/bookings/public` 30/мин, `/api/clients/portal` 60/мин.
- Клиентский портал: фильтр `is_blocked`, валидация файлов по magic bytes + санитизация имени + `nosniff`, эндпоинт перевыпуска portal-токена.
- Публичная регистрация (`/api/auth/register`) теперь выдаёт только роль `client`; роли персонала — лишь по JWT owner/admin.
- nginx: CSP + X-Content-Type-Options + Referrer-Policy (`security-headers.conf`); widget.html — `frame-ancestors *`.
- salary-service: детали ошибок downstream больше не утекают клиенту.

**Надёжность:**
- CI: `.github/workflows/ci.yml` — tsc + Vitest matrix по сервисам + `docker compose build`; E2E по dispatch/cron.
- Бэкапы: `scripts/backup-db.sh` (`pg_dump -Fc` + ротация 14д + проверка целостности).
- docker-compose: `mem_limit`/`cpus` всем сервисам.
- Уведомления: миграция 020 `bookings.notification_outbox` + воркер в booking-service (at-least-once + экспоненциальный backoff, до 5 попыток). Заменил fire-and-forget `setImmediate` в `routes/public.ts`.

**Производительность БД:**
- Sargability: 6 запросов аналитики `starts_at::date BETWEEN` → range-условие (теперь Index Cond по `idx_bookings_company_starts`). Нужные индексы (FIFO, trgm, partial-reminders) уже были.

**Тесты:** `loginViaApi` в E2E мемоизирует токен (1 логин на прогон вместо ~28) — совместимо с rate-limit.

## [2026-06-06] frontend | esbuild-сборка + модули + toast/focus-trap
- `services/frontend`: `public/` → `src/`, добавлен esbuild-пайплайн (`build.mjs`, `package.json`). Бандл+минификация+content-hash в `dist/` (app.js 348KB→253KB); хеш в имени заменил ручной `?v=`. Многоступенчатый Dockerfile (node build → nginx). nginx: иммутабельный кэш для хеш-бандлов, no-cache для HTML.
- Извлечены ES-модули из IIFE: `src/modules/constants.js` (VIEW_TITLES, STATUS_*, месяцы…), `src/modules/utils.js` (escapeHtml, formatPrice, fmtMoney, date-хелперы).
- `src/modules/toast.js` — неблокирующие уведомления (тип выводится из текста); все ~65 `alert()` → `toast()`.
- `src/modules/focus-trap.js` — ловушка фокуса + возврат фокуса в модалках брони и клиента.
- E2E: 39 passed / 1 skipped после рефакторинга.
- ОСТАЛОСЬ (incremental, не критично к запуску): полная пер-view декомпозиция оставшегося ~6900-строчного замыкания app.js на отдельные view-модули. Фундамент (бандлер + модульная структура) готов — выносить view за view теперь безопасно.

## [2026-07-13] ingest | аудит корректности/безопасности → decisions/2026-07-13-security-correctness-audit + сервисные страницы
- Полный аудит всех сервисов + БД + docker-compose + kong тремя ревью-агентами; ~30 находок (4 critical, 7 high, остальное medium/low), все исправлены в PR #1 (`fix/audit-findings`, 4 коммита). Все сервисы typecheck-чистые, 59 unit-тестов зелёные.
- **Critical:** C1 бонусы двигают `bonus_balance` + валидация списания (миграция 028); C2 SAVEPOINT в inventory-worker против «отравленного» события (029); C3 идемпотентность выплат ЗП source_type/source_id (030); C4 очередь-мьютекс отправки WhatsApp.
- **High:** знаковый `balance_delta` finance (030); валидация времени публичной записи; Kong Admin на 127.0.0.1; single-flight refresh; авто-reinit WhatsApp; retention по client_id; broadcast фоновым job.
- **Medium/Low:** RBAC fail-closed во всех сервисах; мастер только со своими записями; расчёт ЗП (largest-remainder, дни месяца, 502 вместо нулей); единое определение визитов/выручки; per-company IANA TZ; ffmpeg-очередь; пер-канальные напоминания (031); portal/build.mjs/company_id.
- **При деплое:** прогнать миграции 028–031; RBAC стал fail-closed; расчёт ЗП падает 502 при недоступном booking-service.
- **Отложено:** L4 (минусовой баланс finance — бизнес-решение), M1 (нужен фид продаж товаров для percent_goods).
- Затронуты страницы: [[decisions/2026-07-13-security-correctness-audit]], [[services/booking-service]], [[services/inventory-service]], [[services/salon-service]], [[services/client-service]], [[services/frontend-service]].

## [2026-07-25] deploy | Проверка прода + фикс «Возвращаемости» (500 с 13 июля)
Проверка деплоя волны 20–24 июля (зарплата DIKIDI, оплата частями, единая форма записи): прод уже был на `e4a0ecd`, контейнеры salary/frontend/booking пересобраны со свежим кодом (проверено по маркерам в dist), миграция 040 применена (`salary.master_service_rates`, `percent_company`/`percent_created` на месте), сайт отвечает 200.

Смоук `scripts/smoke-api.sh` нашёл реальный баг: **`GET /api/bookings/retention` отдавал 500 с 13 июля** — регрессия аудита (5b53374): группировка перешла на `MAX(client_id)`, а `max(uuid)` в Postgres не существует (42883). Фикс `fb9d775`: каст `MAX(client_id::text)::uuid` в обоих запросах. Задеплоено (пересборка только booking-service), тесты 24 passed.

Заодно вычищен дрейф смоук-скрипта (`fb9d775`, `2d02974`): кириллица в query теперь кодируется (сырой UTF-8 в request-line даёт 400 до приложения), график — `/api/salons/schedule/:masterId`, склад — `/stock/lots` (400 без product_id) и `/stock/movements`. Итог смоука: **37/37 зелёные**.

Затронуто: [[services/booking-service]], `scripts/smoke-api.sh`.

## [2026-07-27] migrate | Сотрудники DIKIDI → прод (salons.masters)
Перенесены все 12 сотрудников Samaya из DIKIDI на прод. Источник — апрельский скриншот списка «Сотрудники» (`Wiki/attachments/dikidi/pass3/staff_full_list_12_employees.png`) + карточка Балакеримовой (телефон). Скрипт: `scripts/import-dikidi-staff.sql` (идемпотентный, скип по display_name).

- 11 создано: Тагирова (Администратор), Курбанова (Врач-косметолог), Гидаят (Ассистент), Бабаханова (Администратор), Рамазанова/Мирзаева/Баширова (Менеджер по продажам), Барскова (Ассистент), Магомедова Динара (SMM), Гаджиалиева (Маркетолог), Балакеримова (Врач, +79604080333).
- `provides_services=TRUE` только у трёх врачей (у остальных в DIKIDI 0 услуг) — журнал не засоряется колонками.
- Магомедова Наида уже была — дозаполнены только пустые поля (её category осталась «Администратор» — унаследована от логин-учётки, спорно).
- НЕ перенесено (нет в скриншотах / ждёт Chrome-инструментов): телефоны остальных 10, email, привязки услуг (57/36/60 у врачей), графики. Расширение Claude-in-Chrome установлено; в следующей сессии снять карточки из DIKIDI и добить поля.

## [2026-07-27] cleanup | Категория Наиды + полное удаление демо-данных
- Магомедова Наида: category «Администратор» → «Врач» (унаследованная от логин-учётки была ошибочной).
- Демо-данные сняты с прода штатными откатами `seed-salary-cycle-rollback.sql` + `seed-demo-rollback.sql`: 4 демо-мастера, 20 демо-записей, 7 демо-клиентов, демо-схема ЗП и группа «Демо: Менеджеры». Остатков 0, в `/api/salons/masters` — ровно 12 реальных сотрудников.

## [2026-07-27] feat | Публичный каталог услуг /services (SEO, SSR) + флаг «в меню»
Миграция 041: `services.show_in_menu` (default FALSE), `slug` (ЧПУ транслитерацией, уникален per company, бэкфилл 62 услуг), `image_path`. SSR-страницы в salon-service (`routes/site.ts`): `/services` — адаптивный грид карточек (изображение/заглушка цветом, название, превью описания, «Подробнее»), `/services/:slug` — страница услуги (большое изображение, полное описание, цена/длительность/группа, видео-превью если есть, «Назад к услугам»); SEO server-side: title=название, meta description=превью описания, canonical, og. Меню услуг в шапке обеих страниц. nginx фронта проксирует красивые URL на `/api/salons/public/site/...`. Админка: чекбокс «Отображать в меню» в создании и в карточке услуги (вкладка «Превью»→«Сайт»), колонка ✅/❌ с toggle прямо из списка, загрузка изображения карточки (jpeg/png/webp ≤10МБ, media volume, по образцу видео). Тесты slug (7), смоук 37/37. Каталог пуст, пока владелец не включит услуги флагом.

## [2026-07-27] data | Фото и телефоны сотрудников из апрельских скриншотов DIKIDI
Chrome-инструменты в сессии недоступны, DIKIDI блокирует WebFetch (403) — добыто всё, что было в скриншотах `Wiki/attachments/dikidi/pass3/`:
- **Фото 7 сотрудникам** вырезаны PIL-скриптом из списка сотрудников (аватары ~50px) и карточки Зухры (крупное фото): Бабаханова, Рамазанова, Мирзаева, Баширова, Динара, Гаджиалиева, Балакеримова. Формат — data-URL jpeg в `masters.avatar_url` (конвенция админки), ставилось только при `avatar_url IS NULL` (у Наиды уже было своё). Без фото остались 4: Тагирова, Курбанова, Гидаят, Барскова — у них и в DIKIDI заглушки.
- **Телефон Тагировой** +79388007987 из скриншота её карточки (`master_modal_admin_4tabs.png`). Итого телефоны есть у 3: Тагирова, Балакеримова, Наида.
- **Не добыто:** телефоны/email остальных 9 — их нет в скриншотах, нужен живой DIKIDI (новая сессия Claude Code подхватит установленное Chrome-расширение).

## [2026-07-27] style | Каталог услуг в фирменном стиле «Самая»
Редизайн SSR-страниц `/services`: бордо #93494b + золото #b8894e, тёплый крем, Fraunces/Golos — токены встроены в страницу (фикс: `/tokens.css` собирается с content-hash и из SSR был недоступен — страница рендерилась без бренд-цветов). Каталог разбит на секции по категориям услуг с якорным пилл-меню в шапке (61 услуга плоским гридом и меню из 61 пункта были неюзабельны). Карточки: hover-lift + зум фото, градиентная бордо-заглушка с буквицей Fraunces при отсутствии фото. Страница услуги: хлебные крошки, активная категория в меню, чипы длительности/категории, CTA-ряд («Записаться онлайн» + «Назад»), блок «Ещё из категории» (до 3 услуг). Фирменный тёмный футер. Проверено скриншотами Playwright (desktop 1280).

## [2026-07-27] feat | Страница контактов /contacts (taplink) + правки каталога
- **/contacts** — taplink-колонка в фирменном стиле: логотип, часы (Пн—Вс 9–19), кнопки «Позвонить», «WhatsApp» (wa.me), «Наши услуги», «Как добраться» (Яндекс.Карты), описание клиники. SSR в site.ts, nginx-локация /contacts. По просьбе владельца кнопки онлайн-записи из списка убраны (запись — в футере и на страницах услуг).
- `salons.company_profile` заполнен из скриншота профиля DIKIDI: адрес «Каспийск, Ленина 18, 368305», телефон +7 (964) 050-90-16, часы 9–19, описание.
- Каталог: из шапки убрана кнопка «Записаться», добавлена ссылка «Контакты».
- **Фото услуг из DIKIDI перенести нельзя** — их там нет: ни в списке «Каталог услуг», ни в карточке услуги (проверено по скриншотам pass3). Карточки каталога ждут собственных фото через админку.

## [2026-07-27] feat | Каталог по образцу khodova.ru: обзор направлений + страницы разделов
По референсу владельца (khodova.ru/lazernaya-kosmetologiya): `/services` — карточки направлений (обложка из первого фото услуги или бордо-градиент, «N процедур», «Смотреть»); `/services/category/:slug` — страница направления: крошки, «N процедур · от X ₽», список процедур строками (миниатюра, название, 2 строки описания, цена/длительность, «Подробнее») — как список методик у референса. Меню-пиллы в шапке ведут на разделы. Страница услуги: крошки и «Назад к разделу». SEO на раздел: title «{Раздел} — услуги и цены», description с ценой от. Slug раздела выводится из названия транслитерацией (без миграции). Скриншоты Playwright — ок.

## [2026-07-27] feat | Акции-купоны: сумма в ₽, услуги, индивидуальные ссылки, воронка
Запрос владельца: «купон на 1000 ₽ на список услуг, индивидуальная ссылка, мониторинг набора аудитории». Миграция 042: `promotions.discount_amount` (ровно один тип скидки: % или ₽), `promotion_services` (пусто = любые), `promo_coupons` (token, воронка issued→opened→claimed→used, контакты). API в booking-service: CRUD с типом скидки и services, генерация до 200 ссылок партией, погашение/удаление, счётчики воронки. Публичный лендинг `/promo/<token>` (SSR в booking-service, nginx-локация): бордо-купон с суммой, срок, применимые услуги со ссылками в каталог, форма имя+телефон без JS (CSP-friendly, PRG); первое открытие фиксирует opened_at. Админка: тип скидки ₽/%, чеклист услуг, блок «Индивидуальные ссылки» (генерация с пометкой канала, копирование, статусы, телефоны, погашение), воронка в списке акций. Продажа конвертирует купон-сумму в % от чека. E2E на проде: лендинг→claim→статусы в БД — ок; создание акций/купонов в админке требует роли owner/admin.

## [2026-07-27] feat | Акции v2: общая ссылка со счётчиком, одноразовые купоны, связь с менеджером
- **Миграция 043:** `promotions.public_token` + `page_views`. Общая страница акции `/promo/a/<token>` — одна ссылка для поста/сторис, каждый переход считается; посетитель с телефоном получает личный купон (дедуп по телефону) и попадает в аудиторию. В админке — блок «Ссылка акции» с копированием и счётчиком, «переходов: N» в списке.
- **Одноразовость:** `GET promos/coupon-check?code=KOD-XXXX` — активация купона в продаже по коду с суффиксом; после проведения продажи купон гасится автоматически (`/coupons/:id/use`, доступно любому сотруднику), повторно — «Купон уже использован».
- **Лендинг купона:** услуги акции — мини-карточками (миниатюра/градиент, длительность, цена, переход в каталог); блок «Связаться с менеджером» — WhatsApp с готовым сообщением (после клейма — с кодом купона) и звонок, телефон из профиля компании.
- Грабли: `gen_random_bytes` требует pgcrypto — бэкфилл через md5(random()||id).

## [2026-07-27] feat | Акции v3: сегмент «Акционные», QR-код, +7 в телефоне
- **Миграция 044:** `source='promo'` у клиентов (расширен CHECK), `promo_coupons.client_id`. Клейм на лендинге (купон или страница акции) через `findOrCreateClientId(source='promo')` создаёт карточку клиента и привязывает к купону; ошибка создания клейм не ломает.
- **Клиенты:** сегмент «Акционные» (по source, отдельно от поведенческих), чип с счётчиком в сайдбаре, фильтр `?segment=promo` в client-service.
- **QR:** кнопка «QR» у ссылки акции в админке — canvas в бордо (npm `qrcode` в бандле, CSP-чисто) + «Скачать PNG» для печати/сторис.
- **Телефон на лендингах:** value «+7 » по умолчанию, «8XXXXXXXXXX» нормализуется в «+7…».
- E2E на проде: claim → клиент source=promo → виден в сегменте, купон связан. Тестовые данные удалены.

## [2026-07-28] feat | Аналитика по каждой акции + честный счётчик переходов
- `GET /api/bookings/promos/:id/analytics` — по одной акции: переходы, лиды (оставили телефон) с конверсией, использованные купоны, продажи и выручка. Выручка считается по `bookings.promo_id` (записи хранят применённый промокод), отдельно показывается сумма выданных скидок. В карточке акции — плитки со сводкой.
- **Счётчик переходов честный:** `page_views` +1 только на первый визит браузера (cookie `pv_<promoid>` на год, Path=/promo), перезагрузки не считаются; отфильтрованы боты и предпросмотры мессенджеров (WhatsApp/Telegram/VK/FB дёргают страницу при вставке ссылки в чат) — иначе одна отправка ссылки в чат давала бы фантомные переходы. Проверено на проде: новый браузер +1, две перезагрузки 0, WhatsApp-превью 0.
- Накрученные тестами просмотры «Летней акции» сброшены до реального значения.

## [2026-07-28] fix | Владелец не мог выдать доступ сотруднику
Причина: аккаунт (users.users) существовал только у владельца и Наиды, а создать учётку остальным было негде — вкладка «Доступ» в карточке сотрудника лишь сообщала «учётной записи нет», формы не было, и PATCH мастера намеренно не принимает `user_id` (защита от подмены доступа). Поэтому в «Настройки → Доступ к проекту» висели только 2 записи.
- `PUT /api/salons/masters/:id/account` — привязка учётки к сотруднику отдельным роутом: проверяет компанию пользователя и что он не занят другим мастером (409).
- Вкладка «Доступ»: форма логина (телефон/email, подставляется из карточки), пароля и роли → `POST /api/auth/register` owner-токеном + привязка, дальше сразу открываются 24 чекбокса прав.
- **Важно:** создавать доступ может только роль `owner`. Аккаунт Наиды (+79286117111) — role=master со всеми правами, из-под него register вернёт 403 STAFF_REGISTER_FORBIDDEN. Работать нужно из-под владельца (it0005@ya.ru).
- E2E на проде: создание учётки → привязка → вход сотрудника 200. Тестовая учётка удалена.

## [2026-07-28] feat | Делегирование права выдавать доступ
Владелец (супер-админ `it0005@ya.ru`) теперь может доверить выдачу доступа сотруднику: галочка «Настройки → Управление доступом» (`settings.access`) в карточке сотрудника. Проверка переехала с ролей на право: `canManageAccess = role==='owner' || permissions['settings.access']`, fail-closed. Затронуты `/api/auth/users` (список и PATCH прав), смена чужого пароля, `POST /api/auth/register` для ролей персонала, `PUT /api/salons/masters/:id/account`.
Антиэскалация: делегат не может выдать роль owner, управлять владельцами и их паролями, а также раздавать само право `settings.access` — только владелец. В форме создания доступа роль «Владелец» видна лишь владельцу (нужна, т.к. Балакеримова Зухра — владелец клиники и врач одновременно).

## [2026-07-28] data | Услуги Балакеримовой Зухры
Ей проставлены 34 услуги — все активные, кроме категории «Лазерная эпиляция 3D» (27 шт). Основание: скриншот вкладки «Услуги» её карточки в DIKIDI (`master_card_tab4_services.png`) — 36 услуг, в видимой части только аппаратные и инъекционные (MORPHEUS 8, Архитектура лица, Биоревитализация, Боди Тайт, Ботокс), эпиляции нет. Расхождение 34 против 36 — в DIKIDI всего 93 услуги против наших 61 активной. Правится в карточке сотрудника → «Услуги». У Наиды пока 1 услуга — тоже требует проставления.

## [2026-07-28] feat | Право «Акции» — доступ для SMM без финансов
В каталог прав добавлен модуль `promotions` (view / manage). Раньше акции были закрыты ролью owner|admin, то есть SMM-специалисту пришлось бы выдать администратора вместе с финансами, зарплатой и складом. Теперь эндпоинты промо гейтятся `promotions.view` / `promotions.manage`; `/check` и гашение купона намеренно остались доступны любому сотруднику — нужны при проведении продажи. Пункт меню «Акции» скрыт без `promotions.view` (NAV_PERM: promotion). Дефолты: owner/admin — да, master — нет; владелец включает галочку конкретному сотруднику.

## [2026-07-28] data | Услуги всем сотрудникам по DIKIDI + проверка прав
Расклад услуг приведён к DIKIDI (скриншот `staff_full_list_12_employees.png`, колонка «Услуги»): Наида 60 и Курбанова 57 → у нас обеим все 61 активную; Зухра 36 → 34 (всё, кроме лазерной эпиляции); остальным девяти (администраторы, менеджеры, ассистенты, SMM, маркетолог) — 0, как и в DIKIDI, у них `provides_services=false`.
Проверка новых прав на проде под учёткой Гаджиалиевой (роль master + promotions.*): акции 200, создание акции 201, финансы 403, зарплата 403, управление доступом 403. Тестовая акция удалена.
**Замечание:** у Наиды роль «Сотрудник», но проставлены все 24 права, включая `settings.access`, финансы и зарплату — фактически второй супер-админ. Требует решения владельца.

## [2026-07-31] refactor | Чистые модули из app.js + фикс сдвига дат в аналитике
`app.js` 10 563 → 10 377 строк, вынесено 16 функций в три модуля: `format.js` (цвета-заглушки, JWT-payload, даты, телефоны, размеры файлов, склонение `plural()`), `csv.js` (разбор импорта клиентов), `periods.js` (диапазоны периодов).
**Найденный баг:** периоды считались в четырёх почти одинаковых функциях, и в двух (аналитика, продажи) дата собиралась через `toISOString()` — локальная полночь уезжала в UTC, поэтому в Москве «вчера» показывало позавчера, а «неделя» брала 8 дней вместо 7. Теперь единый `rollingRange`, дата — локальными геттерами. Финансы сохранили свою семантику полных календарных периодов (`calendarRange`: неделя Пн–Вс, месяц/год целиком).
CI: actions → v5 (v4 работали на устаревшем Node 20); `node-version: 20` оставлен намеренно — совпадает с `node:20-alpine` в Dockerfile.
Из корня удалены три архива внешних проверок; рекомендации дизайн-аудита сохранены в [[decisions/2026-06-26-frontend-design-audit]].
Проверка: сборка ок, E2E 39 passed, обход всех разделов админки — ошибок выполнения нет.

## [2026-07-31] feat | Два счётчика на странице акции: открытия и уникальные
Миграция 045: `promotions.page_opens` (бэкфилл = page_views). Теперь считаются и все открытия страницы, и уникальные посетители (первый заход браузера, метка в cookie на год); боты и предпросмотры мессенджеров не считаются вовсе. Разрыв между цифрами показывает, сколько раз ссылку пересматривали. В админке: строка в карточке акции, «открытий: N (M чел.)» в списке, отдельная плитка в аналитике; конверсия в лиды считается от уникальных. Проверено на проде: 4 захода двух браузеров → +4 открытия и +2 уникальных, превью WhatsApp не засчиталось; накрутка от теста сброшена.

## [2026-08-04] feat | График работы: правка выделением, как в DIKIDI
Раньше день редактировался двумя системными `prompt()` по клику, а выходной ставился ⇧+кликом — недоступно для понимания и по одному дню за раз. Теперь: выделение ячеек (клик, ⇧+клик — диапазон в строке сотрудника, клик по числу в шапке — весь столбец, по сотруднику слева — весь его месяц), справа панель «Выбрано: N» с полями рабочего времени и двумя действиями — «Применить изменения» / «Сделать дни нерабочими» (+ «Сбросить выбор»). Правки копятся как dirty и уходят одним «Сохранить», как и было.
Проверено на проде через ssh-туннель: 372 ячейки, выделение 2 → время 09:00–18:00 применилось, выходной проставился, клик по числу выделил все 12 строк, ошибок выполнения нет.
**Инфраструктура тестов:** `tests/playwright.config.ts` читает `BASE_URL` — набор гоняется и по проду (`ssh -f -N -L 3011:192.168.5.15:3010 iTTEST`, затем `BASE_URL=http://localhost:3011 npx playwright test`).
**Важно:** `localhost:3010` на машине владельца — отдельная старая копия в Docker Desktop, не прод. Прогон тестов по ней вводит в заблуждение (так были «проверены» ранние правки; перепроверено по проду — 39 passed).
**Грабли:** Kong режет `/api/auth/login` до 10 попыток в минуту — серия тестовых входов упирается в 429; ждать окно, не дёргая логин.

## [2026-08-05] feat | Мгновенные начисления ЗП после оплаты записи
Запрос владельца: «после оплаты сразу начислять менеджеру и исполнителю, а менеджерам из пула — в конце месяца либо по команде».
Разделение: **сразу по оплате** — доля исполнителя (% его услуг + персональные ставки) и доля менеджера, оформившего запись (фикс. комиссия + % от созданных); **за период** — доля процентного пула (её нельзя разложить по одной записи: пул делится между участниками), ставка за смены, % выручки компании, гарантированная сумма.
Миграция 046: `salary.booking_accrued` (маркер обработки записи — нужен отдельно, т.к. запись может законно не дать начислений) + уникальный индекс `accruals(company, master, source_booking_id, source)`.
`instant-accruals.ts`: воркер опрашивает `bookings.paid_at` напрямую (у фоновой задачи нет токена, БД общая), заявка на обработку — вставка в booking_accrued, расчёт и вставка в одной транзакции. Правило «либо групповое, либо личное» сохранено.
`calculate` отдаёт `accrued_instant` и `to_accrue`; модалка начисления показывает «уже начислено сразу» и начисляет только остаток — иначе деньги ушли бы дважды.
Проверка на проде: 8 оплаченных записей → 6 начислений на 52 297 ₽; после трёх проходов воркера цифры не изменились.

## [2026-08-05] data | Недостающие услуги DIKIDI + все услуги врачу
Из каталога DIKIDI добавлены 12 услуг, которых не было в samaya: липосакция рук (200 000), боди тайт, ЛЛ внутренняя поверхность ног, увеличение губ, архитектура лица, ботокс (верхняя треть / средняя треть и платизма / Louboutin), биоревитализация, увлажнение полимолочной кислотой (лицо+шея / лицо / руки). Цены и длительности — со скриншотов каталога DIKIDI и вкладки «Услуги» карточки Балакеримовой. Заведены две категории: «Хирургия» и «Инъекционная косметология».
Балакеримовой Зухре (врач и владелец) привязаны все 73 активные услуги. У Наиды и Курбановой остаются прежние 61 — как и в DIKIDI, где у них было 60 и 57 из 93.
Новые услуги сразу попали в публичный каталог (`show_in_menu=TRUE`) — разделы «Хирургия» и «Инъекционная косметология» видны на сайте.

## [2026-08-05] fix | Лимит входа на всех сразу + потерянные переходы из мессенджеров
**429 при входе.** Kong не знал реальных адресов клиентов: без `KONG_REAL_IP_*` он видел адрес фронтового nginx-контейнера, и лимит `/api/auth/login` 10/мин делился на весь салон — сотрудники блокировали друг друга. Вдобавок CORS-предзапрос OPTIONS шёл на тот же маршрут и съедал квоту, то есть реально оставалось ~5 попыток на всех. Исправлено: `KONG_TRUSTED_IPS` (только приватные подсети) + `KONG_REAL_IP_HEADER=X-Forwarded-For`, у маршрута явный `limit_by: ip` и 20/мин, OPTIONS уходит на общий маршрут `auth`. Проверено: три запроса с разными X-Forwarded-For → в логе три разных адреса, все 200.
**Переходы по акции занижались.** Бота определяли по названию мессенджера в user-agent — и вместе с превью-краулером отбрасывался живой человек: встроенный браузер WhatsApp тоже пишет «WhatsApp» в UA, а именно оттуда открывают ссылки. Теперь наоборот: считаем то, что выглядит настоящим браузером (Mozilla + Chrome/Safari/Firefox/YaBrowser/Edge), превью и краулеры такими не притворяются. Проверено на проде: человек из WhatsApp засчитан, превью — нет.

## [2026-08-05] data | Полная сверка каталога с DIKIDI: 18 услуг, категории и мастера
Прошлая выгрузка закрыла не весь каталог. Живая сверка вкладки «Услуги» DIKIDI (`company=1674757`, фильтр «Активные», 90 позиций) показала 18 недостающих услуг — и это самая дорогая часть прайса: вся лазерная липосакция (ЛЛ ног 400 000, талии и ягодицы по 250 000, рук и живота по 200 000, галифе/холки/лобок/подмышки/подбородок), фейс тайт и инъекционный блок (Trap tox, лифтинг Нефертити, лечение бруксизма и гипергидроза, коктейль Монако, коррекция ботокса). Добавлены скриптом `scripts/sync-dikidi-services.sql` (идемпотентный, скип по name).
Категории «Хирургия» и «Инъекционная косметология» были выдуманы — в DIKIDI их нет. Заменены на реальные «Лазерная липосакция» (12) и «Фейс тайт» (2), инъекционка вернулась в «Контурную пластику», липосакция рук и архитектура лица — в «Без категории». Итог: 15 категорий, состав совпадает с DIKIDI.
Привязки мастеров тоже разъехались: в samaya врачу были привязаны все 73 услуги, в DIKIDI у неё 35. Пересобрано по факту — Наида 58, Жасмина 56, Балакеримова 35. Разделение осмысленное: аппаратная косметология и эпиляция на косметологах, инъекции, липосакция и тайты только на враче.
Убрано то, чего в DIKIDI нет: «Эпиляция дио» (дубль Diolaze, погашена — на неё ссылается акция), вторая «Консультация» за 0 ₽, тестовая услуга и тестовое переопределение цены 777 ₽ у Наиды. Активных услуг стало 89 (в DIKIDI 90 строк, но «Биоревитализация» там задвоена).
Грабли: `show_in_menu=TRUE` мало — `site.ts` отдаёт в публичный каталог только услуги с непустым `slug`, а прямой INSERT его не заполняет. Восемнадцать новых услуг сначала были невидимы на сайте; slug проставлен тем же транслитом, что даёт `slugify()` из salon-service. Проверено: /services отдаёт разделы «Лазерная липосакция» и «Фейс тайт», страницы услуг открываются.

## [2026-08-07] fix | Схема ЗП не сохранялась второй раз за день
«Изменение схемы ЗП» → «Сохранить» отдавало `Ошибка: internal`. В логах — `new row for relation "schemes" violates check constraint "schemes_check"` (`effective_to >= effective_from`).
Причина в auto-close: при создании схемы предыдущая открытая закрывается датой `effective_from - 1 день`, и условие отбора было `effective_from <= новая дата`. Если схему уже заводили сегодня, под него попадала она сама — ей ставилось «действует до вчера» при начале «с сегодня», и вся транзакция падала. То есть схему можно было завести один раз в день, вторая правка ломалась; на проде так и было — у трёх мастеров схемы с `effective_from = 2026-08-07`.
Теперь правка в тот же день — это замена, а не новый период: строка с тем же `effective_from` и открытым концом удаляется, а auto-close закрывает только схемы, начавшиеся строго раньше (`effective_from <` вместо `<=`). Внешних ссылок на `salary.schemes` нет, история за прошлые дни не трогается.
Затронуто: [[services/salary-service]].

## [2026-08-07] fix | Фото услуги не загружалось: 413 на снимок с телефона
Жалоба «к услугам с видео не добавляется фото». В логах salon-service — шесть подряд `POST /api/salons/services/5ea4016a…/image` с ответом **413**: лимит на изображение стоял 10 МБ, а телефон отдаёт снимок на 12–20 МБ. С видео совпадение случайное — просто фото пытались добавить именно к услуге с роликом; на 300 МБ видео лимит щедрый, на фото — нет.
Теперь принимаем до 30 МБ, а на диск кладём ужатую копию: `image.ts` гонит файл через ffmpeg (он уже в образе ради видео) до ширины 1600 px с сохранением формата и заменяет оригинал, только если результат реально легче. Ошибка ffmpeg не роняет загрузку — остаётся исходник. Плюс проверка размера на клиенте, чтобы 30 МБ не уезжали впустую ради голого 413, и русский текст ошибки вместо `image too large`.
Заодно найдена мина рядом: `cleanupServiceMedia` после перекодировки удаляла **все** файлы с префиксом `<service_id>.`, включая картинку `<id>.img.jpg`, а `image_path` в БД оставался — фото услуги молча исчезло бы с диска, и на сайте была бы битая картинка. Тот же префикс чистил `DELETE /preview-video`. Обе чистки теперь пропускают `.img.`. На проде не выстрелило только потому, что ни у одной услуги пока нет одновременно и видео, и фото (10 с видео, 2 с фото).
Затронуто: [[services/salon-service]], [[services/frontend-service]].

## [2026-08-07] fix | Схема «только процент» не сохранялась при 0% и ставках по услугам
При схеме «только процент» с процентами по каждой услуге («Детальные настройки») кнопка «Сохранить» ничего не делала: клиентская проверка требовала хотя бы один процент больше нуля в основном окне. В логах salary-service запросов нет вообще — форма блокировалась в браузере, до API дело не доходило.
Ноль в основном окне здесь законен: `master_service_rates` полностью перекрывает общий процент, а услуга с персональной ставкой исключается из базы общего (`calculate.ts`) — иначе мастер получил бы дважды. Это и есть модель DIKIDI «20% с одной услуги, 3% с другой, 0 — не начислять».
Проверка теперь при всех нулях спрашивает сервер `GET /schemes/service-rates/:masterId` и пропускает, если персональные ставки заданы. Спрашиваем сервер, а не локальный `msrRates`: он заполняется только при открытии детальной модалки, а ставки могли быть сохранены раньше. Текст ошибки уточнён — где именно указывать процент.
Затронуто: [[services/frontend-service]], [[services/salary-service]].

## [2026-08-07] ux | «Детальные настройки» ЗП записываются вместе со схемой
Ставки по услугам жили отдельной кнопкой «Сохранить», которая сразу писала `PUT /schemes/service-rates/:masterId`. Формально это отдельная сущность (привязана к мастеру, а не к схеме), но человек видит одно окно настройки: набрал ставки, передумал, нажал «Отмена» в схеме — а ставки уже записаны.
Теперь детальная модалка только копит правки в памяти: кнопка называется «Применить», на сервер уходит `PUT` уже после успешного `POST /schemes`. «Отмена» и закрытие окна схемы сбрасывают набранное.
Ключевое условие: `PUT` шлётся **только** если пользователь реально нажал «Применить» или «Сбросить все» для этого же мастера (`msrTouched && msrMasterId === master_id`). Иначе обычная правка процента в схеме отправляла бы пустой набор, а `PUT` заменяет ставки целиком — стёрло бы всё ранее настроенное.
Повторное открытие детальной модалки не перезагружает данные с сервера, пока правки не сброшены, — иначе только что введённое затиралось бы. Если `PUT` не прошёл, схему не откатываем (она уже создана), а пишем в ошибку, что именно не доехало.
Затронуто: [[services/frontend-service]].

## [2026-08-07] feat | Удаление услуг, состав групп, группа при создании услуги
Запрошено: удалять услуги, добавлять/удалять группы, добавлять услуги в группу. По факту в API уже было всё — полный CRUD категорий (`routes/categories.ts`) и мягкое удаление услуги. Не хватало интерфейса.
**Удаление услуги.** Кнопка в футере карточки услуги. Удаление мягкое (`is_active = FALSE`): записи хранят ссылку на услугу и её историческую цену, поэтому строку нельзя сносить. Раз удаление обратимо — у погашенной услуги вместо «Удалить» показывается «Вернуть в работу» (`PATCH is_active: true`), а в списке она помечена бейджем «удалена». Без этого погашенную услугу было бы видно, но не поднять.
**Группы.** Создание/переименование/удаление уже жили в «Настройки → Услуги» — судя по запросу, их там просто не находили. Второй экран заводить не стал: в шапке раздела «Услуги» появилась кнопка «Группы услуг», которая туда и уводит. Дублировать управление в модалке было соблазнительно, но там же и ловушка — первая попытка использовала те же id `svcGroupsList`/`svcGroupNewName`, что и настройки, и молча сломала бы обе.
**Состав группы.** У каждой группы кнопка «Состав» разворачивает чекбоксы по всем активным услугам; отмеченные переносятся в группу, снятые остаются без группы. Шлём `PATCH` только по изменившимся — иначе на 89 услуг ушло бы 89 запросов вместо двух-трёх. Удаление группы услуги не трогает: FK `services_category_id_fkey` объявлен `ON DELETE SET NULL`, поэтому в подтверждении сразу пишем, сколько услуг останется без группы.
**Группа при создании.** В форму быстрого добавления услуги добавлен выбор группы — раньше её можно было назначить только потом, открыв карточку.
Затронуто: [[services/frontend-service]].

## [2026-08-08] feat | Менеджер на позицию записи и комиссия по услуге
На липосакциях в одну запись попадают две-три процедуры, и каждую привёл свой менеджер: «ЛЛ ног» — один, «ЛЛ подбородка» — второй. Менеджер же был один на всю запись (`bookings.manager_id`), и вся комиссия уходила ему.
Миграция 047: `bookings.booking_services.manager_id` (FK на мастеров, `ON DELETE SET NULL` — увольнение не должно уносить позицию с её ценой). NULL значит «как у записи», поэтому старые записи и обычные услуги считаются по-прежнему без миграции данных. В API — `service_managers: {service_id: master_id|null}` рядом с `price_overrides`/`duration_overrides`; при правке шлём и снятые, иначе прежний выбор оставался бы в базе. В расчёте (`calculate.ts`) и в мгновенных начислениях (`instant-accruals.ts`) оформившим считается `svc.manager_id ?? booking.manager_id`; менеджерские базы в мгновенных начислениях стали Map по менеджеру — на одну запись теперь может приходиться несколько строк «за оформление».
**Мина, найденная по дороге.** Индекс `uq_accr_auto_booking` из миграции 008 — UNIQUE по `source_booking_id` для `source_kind='auto_calc'` — разрешал ровно одно авто-начисление на запись. Начислений давно два (исполнителю и менеджеру), и с `ON CONFLICT DO NOTHING` вторая строка **молча пропадала**: доля менеджера просто не начислялась. Не проявлялось только потому, что комиссии менеджерам ещё никто не настраивал — то есть фича не заработала бы вообще. Индекс снят в 047; идемпотентность держит `uq_accruals_booking_source` из 046 — UNIQUE `(company_id, master_id, source_booking_id, source)`.
В интерфейсе менеджер выбирается в строке услуги — селект под названием, а не восьмой колонкой: сетка услуг и так плотная.
Чтобы деньги пошли, нужно ещё завести правило в карточке услуги («Комиссия менеджерам») или процент «от созданных записей» в схеме ЗП — на 2026-08-08 в базе ноль правил комиссий и у всех `percent_created = 0`.
Затронуто: [[services/booking-service]], [[services/salary-service]], [[services/frontend-service]].

## [2026-08-13] ux | Менеджер на позицию записи был не опознаваем
Жалоба «почему при новой записи нельзя указать менеджера на каждую услугу». Проверил на проде через браузер: селект есть, отдаёт полный список из 10 сотрудников, виден (275×41). То есть работало — но выглядело так, что этого не понять.
Две причины. Первая: у селекта не было подписи, он показывал «— как у записи —» прямо под выбором услуги и читался как второй выбор услуги, а не «кто оформил». Вторая: `.form select` (два селектора — класс + тип) перебивал по специфичности одиночный `.bk-svc-manager`, и поле сохраняло рост основного ввода — 42px и шрифт 15px вместо задуманных мелких. Два одинаковых по весу поля подряд окончательно сливались в одно.
Теперь строка «Оформил» + компактный селект (28px, мелкий шрифт), правило `.form .bk-svc-manager` — два класса перебивают `.form select`. Вариант по умолчанию переименован в «как у записи».
Урок на будущее: в этом проекте `.form input, .form select` задаёт габариты всем полям внутри форм — одиночного класса для переопределения не хватает.
Затронуто: [[services/frontend-service]].

## [2026-08-15] investigation | Почему «за выход» ничего не начисляется в конце дня
Вопрос: сотрудникам на «Ставка + % с продаж» в конце дня не приходит начисление за выход.
**Так устроено.** Автоматически (воркер `instant-accruals`, раз в интервал) начисляется только то, что привязано к конкретной оплаченной записи: `booking_executor` и `booking_manager`. Ставка за смену к записи не привязана, она за выход — и попадает в зарплату через расчёт за период: «Зарплата» → «Начислить», где `to_accrue` уже за вычетом мгновенно начисленного. Других источников начислений в коде нет (`grep INSERT INTO salary.accruals` — только ручные и bulk из расчёта).
**Плюс данные.** У всех пятерых на `rate_plus_percent` (Тагирова, Баширова, Наида, Рамазанова, Мирзаева) `rate_amount = 0` и все проценты = 0 — пустые схемы. Даже расчёт за период выдаст им ноль.
Причина, почему пустые схемы вообще сохранились: клиентская проверка есть только для `rate` (ставка > 0) и `percent_only` (хотя бы один процент или ставки по услугам), а для `rate_plus_percent` не было никакой. Добавлена: нулевая ставка вместе с нулевыми процентами больше не сохраняется.
Ложный след, на который я чуть не купился: запрос «сколько рабочих дней в августе» через LEFT JOIN показал «заполнен 1 день, рабочих 0» у всех — на самом деле `salons.master_schedules` пуста целиком, а единицу давал `count(*)` по строке с NULL-ами. Пустой график не обнуляет ставку: `payableDays(undefined, calendarDays)` откатывается на календарные дни.
Затронуто: [[services/frontend-service]], [[services/salary-service]].

## [2026-09-12] ingest | pbx-portal (public.js, callevents.js, docs-api-samaya.md), живые ответы vats05.ru → concepts/telephony-vats-integration
Проектирование интеграции с ВАТС: четыре точки соприкосновения (pull журнала, события, аудио, обратная запись), модель данных схемы `telephony`, экраны, ограничения текущего API.
**Главная находка.** У входящих звонков `employee` пуст всегда (53 из 53 за 8–12 сентября): в `public.js:43` ответивший берётся из `cc_agent`, то есть только для очереди колл-центра, а у клиники входящие идут мимо очереди. Посменный контроль «сколько принял» на одном REST не построить — но в событиях (`callevents.js`) плечо к сотруднику приходит с `employee`, поэтому ответивший восстанавливается из потока `ringing`/`answered`.
**Второе.** Запись отдаётся chunked без `Content-Length` и Range (mp3 генерится ffmpeg на лету) — перемотки в плеере не будет, нужен файловый кэш на стороне samaya.

## [2026-09-12] feat | Каталоги услуг по ссылке
Запрос: «есть ссылка на каталог услуг — нужен публичный каталог, в который можно генерировать ссылку и добавлять услуги». Общий сайт `/services` показывает только `show_in_menu`-услуги и один на всех; клиенту после консультации хочется отправить свою подборку.
Сделано: таблицы `salons.service_catalogs` + `service_catalog_items` (миграция 051), админ-API `/api/salons/catalogs` (CRUD, состав PUT/POST/DELETE, `regenerate`), публичные SSR-страницы `/c/<token>` и `/c/<token>/<slug|id>` на том же шаблоне, что и сайт, модалка «Каталоги по ссылке» в разделе «Услуги».
Решения: токен 16 символов base64url и проверка регуляркой до запроса в БД; чужие `service_id` отсекаются JOIN-ом по `company_id`, а не валидацией; страницы услуг живут внутри каталога, потому что в подборку кладут и скрытые из меню услуги; `X-Robots-Tag: noindex`.
**Деплой:** миграции применяются только при первом старте контейнера postgres (`database/init/03-run-migrations.sh`), на проде 051 надо накатить руками через `docker exec -i samaya-postgres psql -U samaya -d samaya < database/migrations/051_service_catalogs.sql`, затем пересобрать `salon-service` и `frontend-service` (nginx.conf с `/c/`).
Затронуто: [[services/salon-service]], [[services/frontend-service]].


## [2026-09-12] ux | Каталог сайта — в том же списке, что и подборки
После первой версии: «у нас есть уже публичный каталог, его тоже добавить надо». Общий `/services` закреплён первой строкой модалки «Каталоги по ссылке» с копированием ссылки и открытием; его редактор — те же галочки, но они пишут `show_in_menu` (по одной услуге, только изменившиеся), без номеров порядка. Так администратор управляет и общим каталогом, и подборками из одного места.
Затронуто: [[services/frontend-service]].

## [2026-09-12] fix | Ссылки на сайт из админки — на боевой домен, не на location.origin
«В разделе услуги нет ссылки на https://клиника-самая.рф/services». Две причины: ссылка на общий каталог была только внутри модалки, а все адреса собирались из `location.origin` — если админку открыть по IP:порту, клиенту уходила нерабочая ссылка. Теперь в шапке раздела «Услуги» кнопка «Каталог на сайте ↗», а базу для всех клиентских ссылок (каталог, подборки `/c/`, страница услуги) фронт берёт из `GET /api/salons/public/site-url` (= `FRONTEND_URL` salon-service; в compose переменная теперь пробрасывается и ему, не только booking-service).
Затронуто: [[services/salon-service]], [[services/frontend-service]].

## [2026-09-12] fix | «forbidden» при сохранении каталога у мастера с правом на услуги
Скриншот с телефона: редактор каталога, внизу красное «forbidden». В логах — 403 на `POST/PATCH /api/salons/catalogs` от пользователя с `role=master` и `permissions.services.manage=true`. Гейт по правам в `index.ts` его пропускал, а внутри роутов стояла старая проверка `requireRole(['owner','admin'])` — двойная защита из двух эпох RBAC, и старая побеждала.
В `catalogs.ts`, `services.ts`, `categories.ts` проверка роли заменена на `requirePermission('services.manage')` — то же право, что и гейт; иначе мастер с правом на услуги не смог бы и переключать «Отображать в меню» из редактора каталога сайта. Роуты мастеров/должностей/расписания не трогал.
Затронуто: [[services/salon-service]].

## [2026-09-13] feat | Всплывающая карточка входящего у администратора
Всплывающая карточка входящего: сервис подписан на события ВАТС по socket.io через egress-прокси, пишет их в `telephony.call_events`, обогащает клиентом из базы и раздаёт администраторам по SSE `/api/telephony/stream`. Карточка показывает, кто звонит и у кого, даёт открыть/создать клиента и записать. Ключ ВАТС в браузер не уходит.
Затронуто: [[concepts/telephony-vats-integration]], [[services/frontend-service]].

## [2026-09-13] feat | Звонки AI-оператора и его заявки в CRM
В журнале видно, что ответил AI-оператор (клик — резюме и расшифровка под записью), вкладка «AI-заявки» с бейджем новых, карточка по событию `ai_ticket`, «Обработано» закрывает заявку и в ВАТС/Telegram. Миграция `052_telephony_ai.sql`.
Затронуто: [[concepts/telephony-vats-integration]].

## [2026-09-14] fix+feat | «Обработано» гасит карточку звонка насовсем, отметка «клиент/сотрудник»
«Когда нажимаем обработано, чтоб карточка не вылетала повторно». Причина повтора: у фронта не было памяти о закрытых карточках, а сервер при каждом переподключении SSE повторяет идущие звонки (`activeCalls`) и шлёт «звонит» на каждого следующего сотрудника — карточка возвращалась. Теперь `POST /calls/:id/mark {processed}` пишет в новую `telephony.call_marks`, убирает звонок из активных и рассылает событие `handled` — карточка закрывается у всех. На карточке появились чипы «Кто звонил»: «Новый клиент» сразу заводит клиента по номеру, «Сотрудник» запоминается за номером и подписывает следующие звонки. Заодно: «завершён» после `ai_ticket` больше не превращает карточку заявки в «Пропущен». Миграция `053_telephony_call_marks.sql` — на проде накатить руками.
Затронуто: [[concepts/telephony-vats-integration]], [[services/frontend-service]].

## [2026-09-14] fix | Карточка AI-заявки всплывала каждые 10 секунд
Проверка на проде после выката «Обработано»: в `call_events` 9276 событий `ai_ticket` за двое суток — портал ВАТС шлёт событие по последней заявке каждые 10 с, каждый раз с новым `id`, даже когда заявка уже `done`. Дедупликация по id события не спасала, и фронт заново рисовал карточку «AI-оператор принял заявку» на каждый повтор — это и было «вылетает повторно». Теперь `events.handle` сверяет статус с нашей `ai_tickets`: повтор с тем же статусом не пишется и не показывается, карточка поднимается один раз на новую открытую заявку, а закрытие извне уходит в браузеры как `handled`. Мусорные повторы в `call_events` на проде вычищены.
Затронуто: [[concepts/telephony-vats-integration]].

## [2026-12-25] fix | Границы быстрой смены и сверка журнала
- В существующей записи можно создать отсутствующую смену, но нельзя заменить сохранённый выходной или неявно присвоить записи город смены. Проверен фактический PATCH заметки для записи без города.
- Запоздалый 401 не переносит PUT в новый сеанс, в том числе при повторном входе тем же пользователем. Штатная ротация access в том же сеансе сохраняет повтор запроса.
- Журнал берёт `items[].schedule_conflicts` из `GET /api/bookings`. Без результата API не ставит метку; отдельная загрузка смен нужна для шапки. Проверены обе стороны повторяющегося часа Berlin, полночь в Екатеринбурге и фиксированное смещение.
- Форма быстрой смены и подтверждение привязаны к поколению входа до загрузки слотов. Две вкладки: старое подтверждение не отправляет PUT после смены сеанса, в том числе при повторном входе тем же сотрудником; свежая форма сохраняет с собственным снимком. Задержанный GET не восстанавливает старую форму; refresh не закрывает её.
- Источник: `services/frontend/src/app.js`; проверка локальная: RED/GREEN на собранном Chrome с API-фикстурами, `npm test`, `npm run build`, браузерные тесты графика и журнала. Push, выкладка и проверка продакшена не выполнялись.
