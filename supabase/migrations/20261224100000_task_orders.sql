-- «Задача» (P-62): заказ с договорной ценой, маршрутом из точек, фото и видео. Только расширение
-- схемы (ADR-0002): новые колонки с умолчаниями, новая таблица и бакет; `create_option_order`
-- для прежних тарифов работает как раньше. Данных клиентов здесь нет.

-- 1. Договорная цена ----------------------------------------------------------------------------
--
-- `orders.price` — согласованная цена. Пока цену не назначил менеджер и не подтвердил клиент, она
-- пуста: обход, карточка в группе и курьеры смотрят только заказы с ценой (sweep.ts, коммит a615826).
-- Предложенная менеджером цена — в `price_offered`, до согласования.
--   fixed                 — цена по тарифу при заказе (все прежние заказы);
--   awaiting_price        — ждёт цену от менеджера;
--   awaiting_confirmation — менеджер назначил цену, ждём клиента;
--   agreed                — цена согласована и записана в `price`.
alter table public.orders
  add column price_state text not null default 'fixed'
    check (price_state in ('fixed', 'awaiting_price', 'awaiting_confirmation', 'agreed')),
  add column price_offered            numeric check (price_offered >= 0),
  add column price_set_by_tg_id       bigint,
  add column price_set_at             timestamptz,
  add column price_note               text check (char_length(price_note) <= 1000),
  add column price_confirmed_by       text check (price_confirmed_by in ('client', 'admin')),
  add column price_confirmed_by_tg_id bigint,
  add column price_confirmed_at       timestamptz;

-- Прежние заказы (`fixed`) не ограничиваются: среди старых строк кабинета бывают заказы без цены.
alter table public.orders add constraint orders_price_state_price_check check (
  (price_state not in ('awaiting_price', 'awaiting_confirmation') or price is null)
  and (price_state <> 'awaiting_confirmation' or price_offered is not null)
  and (price_state <> 'agreed' or price is not null)
);

comment on column public.orders.price_state is 'Договорная цена (P-62): fixed | awaiting_price | awaiting_confirmation | agreed';
comment on column public.orders.price_offered is 'Цена, предложенная менеджером; в price — после согласования';
comment on column public.orders.price_confirmed_by is 'Кто согласовал цену: client — сам клиент, admin — менеджер за клиента';

-- Заказ по опции (ADR-0006 §6): та же функция и сигнатура. Новое — тариф `quote`: цену назначает
-- менеджер, поэтому заказ создаётся без цены и ждёт её. Вид тарифа берётся из базы, не из аргумента.
create or replace function public.create_option_order(
  p_contact_id        uuid,
  p_client_option_id  uuid,
  p_created_via       text,
  p_form_data         jsonb,
  p_price             numeric,
  p_price_breakdown   jsonb,
  p_tariff_kind       text,
  p_slot_id           uuid,
  p_from_address      text,
  p_to_address        text,
  p_scheduled_for     timestamptz default null,
  p_recipient_contact text default null,
  p_comment           text default null
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact       public.client_contacts;
  v_client_status text;
  v_option_active boolean;
  v_tariff_kind   text;
  v_price_state   text := 'fixed';
  v_order         public.orders;
begin
  select * into v_contact from public.client_contacts where id = p_contact_id;
  if not found or v_contact.status <> 'active' then
    raise exception 'not_linked';
  end if;

  select status into v_client_status from public.clients where id = v_contact.client_id;
  if v_client_status is distinct from 'active' then
    raise exception 'client_inactive';
  end if;

  select co.active and so.active, co.tariff_kind into v_option_active, v_tariff_kind
  from public.client_options co
  join public.service_options so on so.id = co.option_id
  where co.id = p_client_option_id and co.client_id = v_contact.client_id;
  if v_option_active is not true then
    raise exception 'option_unavailable';
  end if;

  if v_tariff_kind = 'quote' then
    -- Цены нет до согласования: курьеры и обход такой заказ не видят.
    if p_price is not null then
      raise exception 'invalid_price';
    end if;
    v_price_state := 'awaiting_price';
  elsif p_price is null or p_price < 0 then
    raise exception 'invalid_price';
  end if;

  insert into public.orders (
    client_id, client_option_id, contact_id, created_via, form_data, price, price_breakdown,
    tariff_kind, slot_id, from_address, to_address, scheduled_for, recipient_contact, comment,
    status, payment_status, price_state
  )
  values (
    v_contact.client_id, p_client_option_id, p_contact_id, p_created_via, p_form_data, p_price,
    p_price_breakdown, p_tariff_kind, p_slot_id, p_from_address, p_to_address, p_scheduled_for,
    p_recipient_contact, p_comment, 'new', 'pending_payment', v_price_state
  )
  returning * into v_order;

  return v_order;
end;
$$;

revoke execute on function public.create_option_order(
  uuid, uuid, text, jsonb, numeric, jsonb, text, uuid, text, text, timestamptz, text, text
) from public, anon, authenticated;
grant execute on function public.create_option_order(
  uuid, uuid, text, jsonb, numeric, jsonb, text, uuid, text, text, timestamptz, text, text
) to service_role;

-- 2. Фото и видео заказа -------------------------------------------------------------------------
--
-- Закрытый бакет: политик на storage.objects для него нет, читать и писать может только сервер
-- (service_role). Видео браузер загружает сам по одноразовой подписанной ссылке, которую выдаёт
-- сервер; фото загружает сервер. 50 МБ — лимит загрузки в Storage и отправки файла ботом.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'order-media', 'order-media', false, 52428800,
  array['video/mp4', 'video/quicktime', 'video/webm', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

-- Учёт файлов: чей файл (проверка при заказе), к какому заказу привязан, когда удалить.
-- Строка появляется до загрузки (выдача ссылки); без заказа через сутки файл удаляет обход,
-- остальные — через 30 дней. Удалённый заказ или контакт оставляет строку: файл удалит обход.
create table public.order_media (
  id         uuid primary key,
  created_at timestamptz not null default now(),
  contact_id uuid references public.client_contacts (id) on delete set null,
  order_id   uuid references public.orders (id) on delete set null,
  kind       text not null check (kind in ('video', 'photo')),
  path       text not null unique check (char_length(path) between 1 and 200),
  mime       text not null check (char_length(mime) between 1 and 100),
  size       bigint not null check (size > 0 and size <= 52428800),
  -- Одно видео и одно фото на заказ; у непривязанных `order_id` пуст, и ограничение их не касается.
  unique (order_id, kind)
);

create index order_media_created_at_idx on public.order_media (created_at);
create index order_media_contact_id_idx on public.order_media (contact_id, created_at)
  where order_id is null;

alter table public.order_media enable row level security;
revoke all on public.order_media from public, anon, authenticated;
grant select, insert, update, delete on public.order_media to service_role;

comment on table public.order_media is 'Фото и видео заказов в бакете order-media (P-62); файлы удаляет обход';
