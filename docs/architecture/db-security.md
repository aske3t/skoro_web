# DB security — аудит доступа к данным (TASK-002 §4)

> Источник: baseline [`20261005224233_remote_schema.sql`](../../supabase/migrations/20261005224233_remote_schema.sql) (`4c86401`) + [`20260929205817_create_leads.sql`](../../supabase/migrations/20260929205817_create_leads.sql).
> Проверки в БД только на чтение: REST-запросы `select` с publishable key, `select` в SQL Editor. **Ничего не исправлялось.**
> Дата: 2026-10-06. Целевая матрица: [CURRENT.md §5](CURRENT.md).
> **[Факт]** — видно в миграции или подтверждено запросом. **[Предп.]** — вывод. ⏳ — ожидает проверки владельцем.
> Находки продублированы в [PROPOSALS.md](PROPOSALS.md) (P-14…P-21).

## 1. Матрица доступа

**Общее для всех таблиц `public`.** **[Факт]**
- RLS включён на всех 11 таблицах.
- `anon` и `authenticated` выданы **все** табличные привилегии: `select`, `insert`, `update`, `delete`, `truncate`, `references`, `trigger` (стандартные grants Supabase).
- Единственный барьер — RLS. Исключение — `leads`: там grants отозваны.
- Все политики — `permissive`, `for select`, `to public`. Политик на запись нет ни на одной таблице.

Эффективный доступ (✅ разрешено, ⛔ запрещено RLS или grants):

| Таблица | anon select | auth select | insert / update / delete (anon, auth) | Политика | Проверка anon (REST) |
|---|---|---|---|---|---|
| `delivery_slots` | ✅ | ✅ | ⛔ (нет политики) | `read slots`: `true` | 200, 3 строки |
| `zones` | ✅ | ✅ | ⛔ | `read zones`: `true` | 200, 5 строк |
| `zone_distances` | ✅ | ✅ | ⛔ | `read zone_distances`: `true` | 200, **0 строк** ⏳ |
| `retail_points` | ✅ | ✅ | ⛔ | `read retail_points`: `true` | 200, 9 строк |
| `skoro_pricing` | ✅ | ✅ | ⛔ | `read skoro_pricing`: `true` | 200, 1 строка |
| `service_config` | ⛔ | ⛔ | ⛔ | **нет** | 200, **0 строк** |
| `orders` | ⛔ (`auth.uid()` = null) | свои | ⛔ | `own orders`: `auth.uid() = user_id` | 200, 0 строк |
| `payments` | ⛔ | свои | ⛔ | `own payments`: `auth.uid() = user_id` | 200, 0 строк |
| `subscriptions` | ⛔ | свои | ⛔ | `own subscriptions`: `auth.uid() = user_id` | 200, 0 строк |
| `profiles` | ⛔ | своя | ⛔ | `own profile`: `auth.uid() = id` | 200, 0 строк |
| `leads` | ⛔ | ⛔ | ⛔ (grants отозваны) | нет (намеренно) | 401, `42501` |

`truncate` RLS не ограничивает, но через PostgREST он недоступен. **[Предп.]** Риск появится только при SQL-доступе от этих ролей.

Схема `public`: `has_schema_privilege(…, 'CREATE')` = `false` для `anon` и `authenticated`. **[Факт]** Проверено владельцем.

## 2. Функции

| Функция | Режим | `search_path` | `execute` |
|---|---|---|---|
| `create_order_for_user(p_from_address, p_to_address, p_slot_id, p_scheduled_for, p_recipient_contact, p_comment default null)` → `orders` | **security definer** | `'public'` (не `''`) | ⏳ В dump отсутствует. **[Предп.]** По умолчанию Supabase выдаёт `execute` ролям `anon`, `authenticated`, `service_role` |

Других функций в `public` нет **[Факт]** (по baseline). Триггеров на `auth.users` нет **[Факт]** (запрос владельца → 0 строк).

## 3. `create_order_for_user` по шагам

1. **`user_id` = `auth.uid()`.** Если `null` → исключение `not authenticated`. Анонимный вызов ничего не создаёт.
2. **Слот:** `select * from delivery_slots where id = p_slot_id`. Если слота нет → `invalid slot`. **Не проверяется**, подходит ли слот к `p_scheduled_for` (запас времени, рабочие часы, время в прошлом). Слот выбирает клиент.
3. **Абонемент:** самый новый по `purchased_at`, где `user_id = auth.uid()`, `status = 'active'`, `remaining_deliveries > 0`, с блокировкой `for update`. **`valid_until` не проверяется.**
4. **Если абонемент найден:**
   - `remaining_deliveries − 1`;
   - заказ: `status = 'new'`, `payment_status = 'paid'`, `price = 0`, `subscription_id` = абонемент.
5. **Если не найден:** заказ с `payment_status = 'pending_payment'` и `price = delivery_slots.base_price`.
6. **Возвращает** вставленную строку `orders`.

**Цена.** Только `base_price` слота. Километраж, доп. точки и доплаты, которые показывает калькулятор, не учитываются ([ADR-0004](adr/0004-pricing-single-source.md), открытый вопрос к TASK-004).

**Два активных абонемента.** Функция не падает, она берёт самый новый с остатком > 0. Падает приложение: `getActiveSubscription` использует `.maybeSingle()`, а он при двух строках возвращает ошибку. Уникального индекса нет: `subscriptions_user_id_idx` — частичный, но не `unique` (TASK-005).

## 4. Отклонения от целевой матрицы и находки

| # | Приоритет | Находка | Предложение |
|---|---|---|---|
| F-1 | 🔴 | `service_config`: RLS без политики, никто не читает. `/dashboard/orders/new` получает `serviceRes.data = null` → `pickSlot()` обращается к `service.operating_*` → форма нового заказа падает при выборе времени. **[Предп.]** Подтвердить: в таблице есть строка ⏳ | Миграция: `create policy … for select to anon, authenticated using (true)` по целевой матрице |
| F-2 | 🟠 | RPC доверяет слоту, выбранному клиентом. Можно заказать срочную доставку по цене дешёвого слота, на время в прошлом или вне рабочих часов | Валидация слота на сервере — TASK-005 (Server Action, Europe/Prague) |
| F-3 | 🟠 | Абонемент списывается без проверки `valid_until` | В TASK-005: условие `valid_until is null or valid_until > now()` |
| F-4 | 🟠 | Цена RPC (`base_price` слота) ≠ цена калькулятора | TASK-004 (ADR-0004) |
| F-5 | 🟠 | `security definer` с `search_path = 'public'` вместо `''` (ADR-0002 §6). Эксплуатация маловероятна: CREATE в `public` у клиентских ролей нет | Миграция: `alter function … set search_path = ''` + полные имена объектов в теле — вместе с TASK-005 |
| F-6 | 🟠 | `execute` на `create_order_for_user`, вероятно, открыт `anon` и `authenticated` ⏳. Для `authenticated` это ожидаемо до TASK-005 | Закрыть в TASK-005 по ADR-0003 |
| F-7 | 🟠 | Baseline начинается с `drop extension if exists "pg_net";` — артефакт diff. На удалённой БД не выполнится (миграция помечена применённой), но на новой (staging, локально) удалит `pg_net` | Решить до staging (TASK-006): отдельной миграцией вернуть `create extension if not exists pg_net`, если он нужен, или оставить. Сам baseline не редактировать |
| F-8 | 🟠 | `zone_distances` пуста для anon при политике `true`. **[Предп.]** Таблица пустая → калькулятор считает километраж = 0 ⏳ | Заполнить матрицу расстояний (данные, TASK-004) |
| F-9 | 🟠 | Опасные значения по умолчанию: `orders.payment_status = 'paid'`, `payments.status = 'paid'`. Любая вставка без явного статуса — «оплачено» | До TASK-006: default `'pending'` + `check`-ограничение на допустимые значения |
| F-10 | 🟢 | `anon` и `authenticated` имеют полные grants на все таблицы (кроме `leads`), защищает только RLS | Defense in depth: отозвать `insert/update/delete/truncate/references/trigger` у `anon` на всех таблицах, у `authenticated` — на справочниках |
| F-11 | 🟢 | Политики «своих строк» объявлены `to public`, а не `to authenticated`. Работает (`auth.uid()` у anon = null), но намерение неявное | Пересоздать `to authenticated` вместе с F-10 |
| F-12 | 🟢 | `on delete cascade` от `auth.users` к `orders` и `payments`: удаление пользователя стирает финансовую историю | Решить до TASK-006: `restrict` или мягкое удаление |
| F-13 | 🟢 | Нет `check (remaining_deliveries >= 0)`; `payment_status` и `status` — свободный текст | Добавить `check`-ограничения (TASK-005) |
| F-14 | 🟢 | `profiles` не создаётся автоматически: нет триггера на `auth.users` и политики insert | Учесть в задаче онбординга B2B |

## 5. Ожидает проверки владельцем ⏳

```sql
select 'service_config' as t, count(*) from service_config
union all select 'zone_distances', count(*) from zone_distances;

select p.proname, p.prosecdef, p.proconfig, p.proacl::text
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public';
```

Синхронность миграций: `npx supabase migration list --db-url "$DB_URL"` (обе версии в Local и Remote), `npx supabase db diff --db-url "$DB_URL"` (пусто).

## 6. Статус после TASK-003 (миграция `20261006044808_harden_public_access`, применена 2026-10-06)

| Находка | Статус | Проверка (REST, publishable key) |
|---|---|---|
| F-1 `service_config` | ✅ закрыта: политика `read service_config` для `anon` и `authenticated` | `GET /service_config` → 1 строка (06:00–24:00) |
| F-6 `execute` RPC | ✅ частично: отозван у `public` и `anon`, остался у `authenticated` до TASK-005. До миграции `proacl` = `{=X/postgres, …, anon=X, authenticated=X, service_role=X}` | `POST /rpc/create_order_for_user` без сессии → `42501 permission denied for function` |
| F-10 grants | ✅ закрыта: `insert/update/delete/truncate/references/trigger` отозваны у `anon` и `authenticated` на всех таблицах `public`, включая default privileges | `POST /zones` → `42501 permission denied for table zones`; `GET /zones` → 200 |
| F-11 политики `to public` | ✅ закрыта: явные роли | — |
| F-8 `zone_distances` | подтверждено: `count(*) = 0` (TASK-004) | — |
| F-2…F-5, F-7, F-9, F-12…F-14 | без изменений, см. [CURRENT §9](CURRENT.md) | — |

`migration list` синхронен, `db diff` пуст (проверено владельцем).

## 7. Пилот бота: миграция `20261105180000_client_options` (ADR-0006)

> **Статус на 2026-11-06: применена владельцем**, типы перегенерированы. Проверена на локальном Postgres (PGlite) со всей цепочкой миграций и ролями `anon`, `authenticated`, `service_role`, default privileges — как в Supabase. Проверку на самой БД делал владелец, вывод агент не видел.

| Объект | anon, authenticated | service_role |
|---|---|---|
| `clients`, `client_contacts`, `client_locations`, `telegram_users`, `service_options`, `client_options`, `notifications`, `bot_sessions` | нет доступа: `revoke all`, RLS включён, политик нет | чтение и запись |
| `create_option_order` (`security definer`, `search_path = ''`) | нет `execute` | `execute` |
| `client_options_check_owner` (функция триггера, без `security definer`, `search_path = ''`) | нет `execute` | — |
| `orders_number_seq` | нет доступа | `usage`, `select` |

**Изменения существующих объектов.** **[Факт]** Сверено с `origin/main`: прод пишет в `orders` только через `create_order_for_user`, читает через `select("*")` в `lib/account/queries.ts`.

| Изменение | Почему совместимо с `main` |
|---|---|
| `orders`: новые колонки и `number` | Все допускают `null` или имеют default. `create_order_for_user` возвращает строку целиком (`returning *`), лишние поля не мешают |
| `orders.user_id` без `not null` | Прод всегда передаёт пользователя. Строки без `user_id` скрыты от кабинета политикой `auth.uid() = user_id` |
| `orders.payment_status`: default `pending_payment`, `check (paid, pending_payment)` | Функция задаёт оба значения явно, других в данных нет (диагностика 2026-11-05: `paid` × 3). Закрывает F-9 для `orders`; `payments` — TASK-006 |
| `leads.delivery_at` | Новая колонка с `null`. Прод читает `leads` своим списком колонок |

**Не меняется до contract-шага:** `create_order_for_user`, старые политики по `user_id`, каскад от `auth.users` (F-12).

## 8. Шаг 5.3 пилота: миграция `20261215120000_orders_sweep` (ADR-0006 §9, P-50)

> **Статус на 2026-12-15: написана, к удалённой БД не применена.** Проверена на локальном Postgres (PGlite) со всей цепочкой миграций; `pg_cron`, `pg_net` и Vault там заменены заглушками, команда задачи выполнена отдельно (17 проверок).

| Объект | anon, authenticated | service_role |
|---|---|---|
| `order_declines` | нет доступа: `revoke all`, RLS включён, политик нет | чтение и запись |
| `orders.escalated_at`, `accepted_by_tg_id`, `accepted_by_name` | как у `orders` (только свои строки по старой политике) | чтение и запись |
| Задача `pg_cron` `orders-sweep` | — | — |

- **Изменения существующих объектов** — только новые колонки `orders` (допускают `null`) и частичный индекс. **[Факт]** Код `main` их не читает: `select("*")` в `lib/account/queries.ts` лишние поля не ломают.
- **Схемы `cron`, `net`, `vault`.** **[Факт по документации Supabase]** У схемы `net` право `USAGE` выдано `PUBLIC`, поэтому `anon` и `authenticated` формально видят `net.http_request_queue` и `net._http_response`. Данные это не открывает: схема `net` не отдаётся через Data API, а обе роли — `NOLOGIN`. Отзывать `PUBLIC` агент не стал: это настройка Supabase.
- **Секрет в очереди.** Пока запрос не ушёл, `pg_net` держит расшифрованный `cron_secret` в `net.http_request_queue` (ADR-0006 §9): его видит роль, которая входит в базу. Приемлемо — в базу входят владелец и сервисные роли.
- **Проверка после применения** (SQL Editor):

  ```sql
  select n.nspname as schema, r.rolname as role,
         has_schema_privilege(r.rolname, n.nspname, 'USAGE') as usage
  from pg_namespace n cross join pg_roles r
  where n.nspname in ('cron', 'vault', 'net') and r.rolname in ('anon', 'authenticated')
  order by 1, 2;
  ```

  Ожидается `usage = false` для `cron` и `vault`; для `net` — `true` (см. выше).

## 9. Админка клиентов: миграция `20261215210000_client_admin` (ADR-0007 §6, P-53)

> **Статус на 2026-12-15: написана, к удалённой БД не применена.** Проверена на локальном Postgres (PGlite) со всей цепочкой миграций, роли и default privileges — как в Supabase: 50 проверок миграции и 8 проверок стыка с `lib/clients`. Одновременный вызов с двух соединений не проверялся: PGlite держит одно.

| Объект | anon, authenticated | service_role |
|---|---|---|
| `admin_create_client(jsonb)` (`security definer`, `search_path = ''`) | нет `execute` | `execute` |
| `clients`: `created_by_tg_id`, `updated_at`, `updated_by_tg_id` | нет доступа, как ко всей таблице | чтение и запись |
| `client_contacts`, `client_options`: `updated_at`, `updated_by_tg_id`; `client_locations`: ещё и `active` | нет доступа | чтение и запись |
| `leads`: `client_id`, `tg_chat_id`, `tg_message_id` | нет доступа | чтение и запись |

- **Граница доступа — сервер.** Функция не проверяет, что `created_by_tg_id` — админ: её вызывает только `service_role`, а права проверяет `requireAdmin` (`src/lib/clients/require-admin.ts`) первой строкой каждого Server Action.
- **Атомарность.** Сбой на контакте, точке, опции или заявке не оставляет ни клиента, ни его частей. Две попытки создать клиента из одной заявки встают в очередь на `select … for update`, вторая получает `lead_already_linked`.
- **Повтор с тем же `client.id`** возвращает уже созданного клиента и ничего не пишет: двойное нажатие и потерянный ответ не создают второго.
- **Изменения существующих таблиц** — только новые колонки: допускают `null` или имеют default. **[Факт]** Код `main` читает `leads` и таблицы клиентов своими списками колонок, сниппеты `ops/clients.md` работают без изменений.
- **Удаление клиента** обнуляет `leads.client_id`, заявка остаётся.
- **Проверка после применения** (SQL Editor):

  ```sql
  select r.rolname as role,
         has_function_privilege(r.rolname, 'public.admin_create_client(jsonb)', 'execute') as can_create,
         has_table_privilege(r.rolname, 'public.clients', 'select') as reads_clients
  from pg_roles r
  where r.rolname in ('anon', 'authenticated', 'service_role')
  order by 1;
  ```

  Ожидается `true` в обоих столбцах только у `service_role`.

## 10. Статусы вопросов и заметка по точке: миграция `20261217100000_lead_stages_location_note` (P-54, P-55)

- **[Факт]** Новых таблиц, функций, политик и прав нет. Добавлены колонка `client_locations.note` и три значения в `leads_status_check`.
- **[Факт]** `admin_create_client` заменена через `create or replace`: права, `security definer` и пустой `search_path` сохранились. Проверено на локальном Postgres (PGlite) со всей цепочкой миграций: `anon` и `authenticated` вызвать её не могут, таблиц `clients` и `leads` не видят.
- **`note`** читает и пишет только сервер (`service_role`). В форму заказа клиента и карточку заказа она не попадает: их запросы перечисляют колонки явно.

## 11. Заметка и причина отказа у вопроса: миграция `20261218100000_lead_notes` (P-55)

- **[Факт]** Новых таблиц, функций, политик и прав нет. В `leads` добавлены `admin_note` и `decline_reason`: `text`, допускают `null`, `check (char_length(...) <= 1000)`.
- **[Факт]** У `anon` и `authenticated` прав на `leads` нет (§1), новые колонки их не получают. Проверено на PGlite со всей цепочкой миграций: обе роли не читают и не пишут колонки (`42501`), `service_role` пишет 1000 знаков, 1001 отклоняется (`23514`), у старых строк колонки `null`.
- **[Факт]** Пишет только Server Action админки внутри `withAdmin`, условным `update` (`kind = 'question'`, `client_id is null`, нужный статус). В сообщения Telegram тексты не попадают, в лог — только код ошибки БД.

## 12. Тип точки «забор / приём»: миграция `20261218120000_location_kinds` (P-56)

- **[Факт]** Новых таблиц, политик и прав нет. В `client_locations` добавлены `is_pickup boolean not null default true`, `is_dropoff boolean not null default false` и `client_locations_kind_check check (is_pickup or is_dropoff)`.
- **[Факт]** `admin_create_client` заменена через `create or replace`; от версии §10 отличается только двумя колонками во вставке точек. Права, `security definer` и пустой `search_path` сохранились.
- **[Факт] Проверено на PGlite со всей цепочкой миграций (15 проверок):** старая точка стала точкой забора; прежний формат вызова (без типа) создаёт точку забора; тип сохраняется как передан; точка без типа отклоняется проверкой, и клиент не создаётся; `anon` и `authenticated` не вызывают функцию и не читают колонки (`42501`); `service_role` вызывает. Проверки §9–§11 (63 и 9) прошли без изменений.
- **[Факт]** Пункт приёма в заказе сервер берёт только из точек клиента с `is_dropoff`; адрес в `orders.to_address` — из базы, а не из формы.

## 13. Услуги клиента: миграция `20261221100000_client_services` (ADR-0008 §8, P-58)

> **Статус на 2026-12-21: написана, к удалённой БД не применена.** На PGlite не проверялась: dev-зависимость — с согласия владельца (P-57, шаг 4а).

| Объект | anon, authenticated | service_role |
|---|---|---|
| `admin_add_client_service(jsonb)` (`security definer`, `search_path = ''`) | нет `execute` | `execute` |

- **[Факт]** Новых таблиц, колонок, политик и прав на таблицы нет. Функция пишет строку `service_options` с `client_id` клиента и строку `client_options`; триггер `client_options_check_owner` по-прежнему не даёт подключить чужую уникальную опцию.
- **[Факт]** Граница доступа — сервер, как у `admin_create_client` (§9): функцию вызывает только `service_role` из Server Action внутри `withAdmin`; значения проверяет `lib/clients/service.ts` (название, тариф реестром, точки по умолчанию — свои и включённые).
- **[Факт]** Атомарность и повтор: обе строки в одной транзакции; повтор с тем же `service.id` возвращает уже созданную услугу. Клиент блокируется `for update`: одновременные услуги не получают один `display_order`.
- **[Факт]** Доплаты (`tariff_params.extras`) — данные в существующей колонке `jsonb`, схема не меняется. **[Предп.]** Старый код отклоняет тариф с `extras` (`tariff_invalid`): такие тарифы — только после выпуска кода в `main`.
- **Проверка после применения** (SQL Editor):

  ```sql
  select r.rolname as role,
         has_function_privilege(r.rolname, 'public.admin_add_client_service(jsonb)', 'execute') as can_add_service
  from pg_roles r
  where r.rolname in ('anon', 'authenticated', 'service_role')
  order by 1;
  ```

  Ожидается `true` только у `service_role`.

## 14. Правка точки: миграция `20261221200000_location_edit` (шаг 4, P-56, P-60)

> **Статус на 2026-12-21: написана, к удалённой БД не применена.** Проверена агентом на PGlite во временной папке (заглушки таблиц и ролей): чужая правка → `conflict`, чужая точка → `location_not_found`, снятый забор чистит только услуги без своих ролей точек, права ниже. В репозитории проверки нет — шаг 4а.

| Объект | anon, authenticated | service_role |
|---|---|---|
| `admin_update_location(jsonb)` (`security definer`, `search_path = ''`) | нет `execute` | `execute` |

- **[Факт]** Новых таблиц, колонок, политик и прав на таблицы нет. Функция меняет одну строку `client_locations` (только точку этого клиента: `id` и `client_id`) и, при снятом типе, `tariff_params` / `form_defaults` его `client_options` без ключа `form_defaults.points`.
- **[Факт]** Граница доступа — сервер, как у §9 и §13: вызывает только `service_role` из Server Action внутри `withAdmin`; значения проверяет `lib/clients/location.ts` схемой точки.
- **[Факт]** Защита от одновременной правки: строка блокируется `for update`, `updated_at` из формы сверяется через `is distinct from` — без него тоже `conflict`. Изменённым опциям обновляется `updated_at`.
- **[Факт]** «➕ Точка» и «Отключить / Включить» — без функций: `insert` и `update … where updated_at = …` из Server Action (ADR-0007 §3).
- **Проверка после применения** (SQL Editor):

  ```sql
  select r.rolname as role,
         has_function_privilege(r.rolname, 'public.admin_update_location(jsonb)', 'execute') as can_update_location
  from pg_roles r
  where r.rolname in ('anon', 'authenticated', 'service_role')
  order by 1;
  ```

  Ожидается `true` только у `service_role`.

## 15. «Задача»: миграция `20261224100000_task_orders` (P-62)

> **Статус на 2026-12-24: написана, к удалённой БД не применена.** Проверена агентом на PGlite во временной папке (заглушки таблиц, ролей и `storage.buckets`): тариф `quote` → заказ без цены в `awaiting_price`, с ценой → `invalid_price`; прочие тарифы как раньше; ограничения цены по состоянию; одно видео на заказ; права ниже. В репозитории проверки нет — шаг 4а.

| Объект | anon, authenticated | service_role |
|---|---|---|
| `orders.price_state`, `price_offered`, `price_set_*`, `price_note`, `price_confirmed_*` | как у остальных колонок `orders` (кабинет видит только свои строки, политика «own orders») | всё |
| `create_option_order(…)` — та же сигнатура, `create or replace` | нет `execute` | `execute` |
| `order_media` (RLS включён, политик нет) | нет прав | `select, insert, update, delete` |
| бакет `order-media` (`public = false`, 50 МБ, видео и фото) | политик на `storage.objects` для бакета нет — доступа нет | всё (обходит RLS) |

- **[Факт]** Договорная цена: у заказа с тарифом `quote` (вид берётся из `client_options`, не из аргумента) цены нет, `price_state = 'awaiting_price'`; с ценой такой заказ функция отклоняет. Ограничение `orders_price_state_price_check`: в `awaiting_*` цены нет, в `awaiting_confirmation` есть `price_offered`, в `agreed` есть цена. Строки `fixed` (все прежние) не ограничены.
- **[Факт]** Обход и группа курьеров смотрят только заказы с ценой (`sweep.ts`, коммит `a615826`): заказ без цены курьеры не видят.
- **[Факт]** Видео браузер загружает сам по подписанной ссылке на загрузку (`createSignedUploadUrl`, 2 часа, один путь). Ссылку выдаёт Server Action после проверки `initData` и контакта; путь — `<contact_id>/<id>.<ext>`. Читать файлы может только сервер; админам он даёт подписанные ссылки на чтение на 7 дней (кнопки в «Нужна цена»).
- **[Факт]** При заказе сервер проверяет строку `order_media`: этого контакта, без заказа, не старше суток, файл есть в Storage. Видео без заказа — не больше 5 за сутки на контакт.
- **[Факт]** Срок хранения: обход удаляет файлы без заказа через сутки и все файлы через 30 дней (сначала файл, потом строка). Удалённый заказ или контакт оставляет строку с `null` — файл удалит тот же обход.
- **[Предп.]** Политики на `storage.objects`, заведённые для других бакетов без условия `bucket_id`, открыли бы и этот бакет. В миграциях проекта политик Storage нет; проверка ниже.
- **Проверка после применения** (SQL Editor):

  ```sql
  select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'order-media';

  select policyname, cmd, roles, qual from pg_policies where schemaname = 'storage' and tablename = 'objects';

  select r.rolname as role,
         has_table_privilege(r.rolname, 'public.order_media', 'select') as media_select,
         has_function_privilege(r.rolname,
           'public.create_option_order(uuid, uuid, text, jsonb, numeric, jsonb, text, uuid, text, text, timestamptz, text, text)',
           'execute') as can_order
  from pg_roles r
  where r.rolname in ('anon', 'authenticated', 'service_role')
  order by 1;
  ```

  Ожидается: бакет `public = false`, `52428800`; политик на `storage.objects` нет (или каждая с условием на свой `bucket_id`); `true` только у `service_role`.
