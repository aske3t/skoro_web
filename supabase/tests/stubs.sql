-- Заглушки Supabase для проверок миграций на PGlite (P-57). Выполняются до первой миграции.
-- В настоящей базе всё это создаёт Supabase; здесь — минимум, на который ссылаются миграции
-- и проверки. Миграции не правятся: чего нет в PGlite, подменяется только здесь и в db.ts.

-- Роли ------------------------------------------------------------------------------------------
-- Подменено: роли Supabase. Как в Supabase — NOLOGIN; service_role обходит RLS.
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;

grant usage on schema public to anon, authenticated, service_role;

-- Default privileges, как в Supabase: новые таблицы, функции и последовательности в public
-- сразу доступны anon, authenticated и service_role. Поэтому проверка прав ловит миграцию,
-- которая забыла `revoke`. Функциям PostgreSQL сам даёт `execute` роли PUBLIC.
alter default privileges for role postgres in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on functions to anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on sequences to anon, authenticated, service_role;

-- auth ------------------------------------------------------------------------------------------
-- Подменено: схема Supabase Auth. Baseline ссылается на auth.users (внешние ключи) и auth.uid()
-- (политики и create_order_for_user). Здесь — только id пользователя.
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid()
);

-- В Supabase auth.uid() читает sub из JWT запроса. Здесь — из настройки request.jwt.claim.sub:
-- без неё null, как у anon.
create function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;

-- extensions ------------------------------------------------------------------------------------
-- Подменено: схема Supabase для расширений. Миграция orders_sweep ставит туда pg_net.
create schema extensions;

-- pg_cron ---------------------------------------------------------------------------------------
-- Подменено: расширения pg_cron в PGlite нет. `create extension pg_cron` вырезает db.ts.
-- cron.schedule, как настоящая, обновляет задачу с тем же именем, а не создаёт вторую.
-- Задачи не запускаются: проверки выполняют команду задачи сами.
create schema cron;

create table cron.job (
  jobid    bigserial primary key,
  schedule text not null,
  command  text not null,
  jobname  text unique
);

create table cron.job_run_details (
  runid    bigserial primary key,
  jobid    bigint,
  end_time timestamptz
);

create function cron.schedule(job_name text, schedule text, command text)
returns bigint
language sql
as $$
  insert into cron.job (jobname, schedule, command)
  values (job_name, schedule, command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
  returning jobid
$$;

-- pg_net ----------------------------------------------------------------------------------------
-- Подменено: расширения pg_net в PGlite нет. `create extension pg_net` вырезает db.ts.
-- net.http_post с той же сигнатурой ничего не отправляет, а пишет запрос в net.test_requests.
create schema net;

create table net.test_requests (
  id                   bigserial primary key,
  url                  text,
  body                 jsonb,
  headers              jsonb,
  timeout_milliseconds integer
);

create function net.http_post(
  url                  text,
  body                 jsonb default '{}'::jsonb,
  params               jsonb default '{}'::jsonb,
  headers              jsonb default '{"Content-Type": "application/json"}'::jsonb,
  timeout_milliseconds integer default 5000
)
returns bigint
language sql
as $$
  insert into net.test_requests (url, body, headers, timeout_milliseconds)
  values (url, body, headers, timeout_milliseconds)
  returning id
$$;

-- Vault -----------------------------------------------------------------------------------------
-- Подменено: Supabase Vault. Секреты лежат открытым текстом, decrypted_secrets — только имя
-- и значение. Данных нет: проверки кладут выдуманные значения сами.
create schema vault;

create table vault.secrets (
  name   text primary key,
  secret text not null
);

create view vault.decrypted_secrets as
  select name, secret as decrypted_secret from vault.secrets;
