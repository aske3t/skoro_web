-- Шаг 5.3 пилота (P-50, ADR-0005 §4, ADR-0006 §7 и §9): курьеры, отказ с причиной, передача менеджеру,
-- отмена клиентом и обход заказов раз в минуту. Только расширение схемы (ADR-0002, дополнение).
-- Секретов, адресов и данных клиентов здесь нет: адрес обхода и его секрет владелец кладёт в Supabase Vault.

-- orders -------------------------------------------------------------------------------------

alter table public.orders
  -- Когда заказ, который никто не принял за 10 минут, передан менеджеру.
  add column escalated_at      timestamptz,
  -- Кто принял заказ; не перезаписывается, в отличие от `handled_by_*` (последний нажавший).
  add column accepted_by_tg_id bigint,
  add column accepted_by_name  text;

-- Обход смотрит только новые заказы.
create index orders_new_created_at_idx on public.orders (created_at) where status = 'new';

comment on column public.orders.escalated_at is 'Когда непринятый заказ передан менеджеру (обход заказов)';
comment on column public.orders.accepted_by_tg_id is 'Telegram id курьера или админа, принявшего заказ';
comment on column public.orders.accepted_by_name is 'Имя принявшего заказ';

-- Отказы курьеров ------------------------------------------------------------------------------

-- Одна строка на пару «заказ + курьер». Причина приходит ответом на сообщение бота в группе:
-- по `prompt_chat_id` и `prompt_message_id` бот находит, к какому отказу она относится.
create table public.order_declines (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  order_id          uuid not null references public.orders (id) on delete cascade,
  courier_tg_id     bigint not null,
  courier_name      text not null check (char_length(courier_name) between 1 and 200),
  reason            text check (char_length(reason) <= 1000),
  reason_at         timestamptz,
  prompt_chat_id    bigint,
  prompt_message_id bigint,
  unique (order_id, courier_tg_id),
  constraint order_declines_prompt_pair check ((prompt_chat_id is null) = (prompt_message_id is null)),
  constraint order_declines_reason_pair check ((reason is null) = (reason_at is null))
);

create index order_declines_prompt_idx on public.order_declines (prompt_chat_id, prompt_message_id)
  where prompt_message_id is not null;
create index order_declines_pending_idx on public.order_declines (created_at) where reason is null;

alter table public.order_declines enable row level security;
revoke all on public.order_declines from public, anon, authenticated;
grant select, insert, update, delete on public.order_declines to service_role;

comment on table public.order_declines is 'Отказы курьеров от заказа с причиной (P-50)';

-- Обход заказов раз в минуту (ADR-0006 §9) ---------------------------------------------------------

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Адрес и секрет читаются из Vault по имени. Пока владелец их не завёл, запрос не отправляется:
-- выборка пуста, и задача каждую минуту тихо ничего не делает. Повторный `cron.schedule` с тем же
-- именем обновляет задачу, а не создаёт вторую.
select cron.schedule(
  'orders-sweep',
  '* * * * *',
  $job$
  select net.http_post(
    url := secrets.url,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || secrets.secret
    ),
    timeout_milliseconds := 10000
  )
  from (
    select
      (select decrypted_secret from vault.decrypted_secrets where name = 'orders_cron_url') as url,
      (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret') as secret
  ) as secrets
  where secrets.url is not null and secrets.secret is not null
  $job$
);

-- История запусков сама не чистится (документация Supabase Cron): раз в сутки — старше 7 дней.
select cron.schedule(
  'orders-sweep-history-cleanup',
  '17 3 * * *',
  $job$
  delete from cron.job_run_details where end_time < now() - interval '7 days'
  $job$
);
