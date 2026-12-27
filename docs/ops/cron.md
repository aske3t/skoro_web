# Обход заказов раз в минуту (Supabase Cron)

> Для владельца. Решение — [ADR-0006 §9](../architecture/adr/0006-client-options-and-bot-orders.md), шаг 5.3 [плана пилота](../tasks/bot-client-pilot.md); договорная цена — [ADR-0008 §6](../architecture/adr/0008-client-services-and-tariffs.md). Обновлено 2026-12-27.

Раз в минуту база вызывает `POST /api/cron/orders`. Что делает обход:
- **передаёт менеджеру** новый заказ, который никто не принял за 10 минут: сообщение в чат админов;
- **досылает карточку заказа** в группу, если её там нет дольше минуты (P-49). Не больше 5 попыток на заказ;
- **сообщает об отказе курьера без причины** через 5 минут: «причина не указана»;
- **договорная цена** («Задача»): досылает «💬 Нужна цена», если не ушло; цену не назначили 30 минут — одно напоминание в чат админов. Пока цена не согласована, заказ первые два правила не трогают; после согласия 10 минут и минута считаются от согласования;
- **удаляет фото и видео заказов**: без заказа — через сутки, остальные — через 30 дней.

Обход смотрит только заказы за последние сутки: старые непринятые заказы не всплывают.

Задачу `orders-sweep` создаёт миграция `20261215120000_orders_sweep`. Пока в Vault нет адреса и секрета, она каждую минуту ничего не делает.

**Секреты** (`CRON_SECRET`, секрет обхода Vercel) в чат не присылай и не коммить.

## 1. Секрет в Vercel

```bash
openssl rand -hex 32
```

Vercel → Settings → Environment Variables → `CRON_SECRET`, тип Secret:
- **Preview** — сейчас, для проверки на ветке;
- **Production** — на шаге 6, другое значение.

Затем Redeploy сборки ветки.

## 2. Миграция

```bash
read -s DB_URL && export DB_URL
npx supabase migration list --db-url "$DB_URL"
npx supabase db push --db-url "$DB_URL"
```

В Remote должна отсутствовать только `20261215120000`. ⚠️ База общая с продом: миграция включает `pg_cron` и `pg_net`, добавляет колонки и таблицу. Код прода их не читает.

## 3. Адрес и секрет в Vault

Supabase → SQL Editor. Подставь значения только здесь, в файл их не записывай. Значение пишется **без** `<` и `>` — это пометка «вставь сюда»; одинарные кавычки остаются. Адрес — одной строкой, без переносов:

```sql
select vault.create_secret('<CRON_SECRET из п. 1>', 'cron_secret');
select vault.create_secret(
  'https://skoro-web-st78-git-feature-bot-clients-asket-s-projects.vercel.app/api/cron/orders?x-vercel-protection-bypass=<секрет обхода Vercel>',
  'orders_cron_url'
);
```

Секрет обхода — тот же, что в `APP_URL` на Preview (Vercel → Deployment Protection → Protection Bypass for Automation). `x-vercel-set-bypass-cookie` сюда не нужен.

**Сменить значение** (на шаге 6 — адрес `https://skorouvas.cz/api/cron/orders` и `CRON_SECRET` Production):

```sql
select vault.update_secret(
  (select id from vault.secrets where name = 'orders_cron_url'),
  'https://skorouvas.cz/api/cron/orders'
);
```

## 4. Проверка

Через минуту-две:

```sql
-- запуски задачи
select status, return_message, start_time
from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'orders-sweep')
order by start_time desc
limit 5;

-- ответы эндпоинта (хранятся 6 часов)
select status_code, content::text, error_msg, created
from net._http_response
order by created desc
limit 5;
```

Ожидается `succeeded` у запусков и `status_code = 200` с ответом вида `{"escalated":0,"cardsResent":0,"cardsFailed":0,"cardsGivenUp":0,"declinesReported":0}`.

| Что видно | Причина |
|---|---|
| `503` | `CRON_SECRET` не задан в Vercel для этой сборки |
| `401` с `"Protected deployment"` в ответе (или `302` на страницу входа) | Запрос не прошёл защиту Vercel: в `orders_cron_url` нет верного `x-vercel-protection-bypass` |
| `401` с пустым ответом | Защиту прошёл, но `CRON_SECRET` в Vault и в Vercel различаются (частая причина — значение записано вместе с `<>`). Значение Secret в Vercel не посмотреть: задай новое в обоих местах и сделай Redeploy |
| `error_msg` про таймаут | Сборка не отвечает за 10 с — смотри логи Vercel, строки `[sweep]` |
| Ответов нет вовсе | Нет секретов в Vault: задача тихо ничего не делает |

## 5. Пауза и возобновление

```sql
select cron.alter_job((select jobid from cron.job where jobname = 'orders-sweep'), active := false);
select cron.alter_job((select jobid from cron.job where jobname = 'orders-sweep'), active := true);
```

Задача одна на базу: она бьёт туда, куда указывает `orders_cron_url`. Пока идёт пилот — в ветку, после шага 6 — в прод.

История запусков старше 7 дней удаляется задачей `orders-sweep-history-cleanup` раз в сутки.
