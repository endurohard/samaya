# Проверки finance-service

```sh
npm test
npx tsc -p tsconfig.json --noEmit
npm run build
```

`expense-audit.integration.test.ts` проверяет реальные SQL-триггеры, миграцию и HTTP-роуты. По умолчанию он **пропущен**, чтобы обычный запуск не трогал чью-либо БД.

Для полного прогона нужен **отдельный одноразовый** PostgreSQL: локальный TCP `127.0.0.1:55486`, пользователь `finance_test`, база `postgres`, trust-аутентификация. При `FINANCE_TEST_DATABASE=isolated` setup жёстко выбирает именно этот адрес; произвольный `DATABASE_URL` игнорируется.

Пример создания в scratch (не использовать уже занятый каталог):

```sh
PGROOT="$HOME/.hermes/cache/scratch/samaya-finance-pg"
initdb -D "$PGROOT" -A trust -U finance_test
pg_ctl -D "$PGROOT" -l "$PGROOT.log" \
  -o "-p 55486 -h 127.0.0.1 -k $HOME/.hermes/cache/scratch" start
FINANCE_TEST_DATABASE=isolated npm test
pg_ctl -D "$PGROOT" stop -m fast
```

**Важно:** интеграционный тест удаляет и пересоздаёт схему `finance` только в этой выделенной БД. Не направлять этот порт на прод/общую дев-базу. Использовать локальный PostgreSQL; все вставляемые компании/счета фиктивные.

Миграция `086_finance_expense_audit.sql` создаёт append-only аудит без бэкфилла старых проводок. Проверяется, что существующая проводка и остаток не изменились, а аудит до новых действий пуст. Изменение и soft-delete требуют `set_config('finance.actor_user_id', <uuid>, TRUE)` внутри транзакции — роуты делают это сами; для создания актор берётся из `created_by_user_id`.
