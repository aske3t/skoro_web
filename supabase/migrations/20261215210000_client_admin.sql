-- Админка клиентов в служебном боте (ADR-0007 §6, P-52, P-53). Только расширение схемы
-- (ADR-0002, дополнение): новые колонки и функция, код `main` их не читает.
-- Данных клиентов здесь нет: репозиторий публичный, их вводят админы в Mini App.

-- Клиенты, контакты, точки, опции ---------------------------------------------------------------

-- `updated_at` пишет код админки, а не триггер: по нему форма узнаёт, что строку уже изменил
-- другой админ. Вход клиента по приглашению меняет контакт, но не должен сбивать чужую правку.
alter table public.clients
  add column created_by_tg_id bigint,
  add column updated_at       timestamptz not null default now(),
  add column updated_by_tg_id bigint;

alter table public.client_contacts
  add column updated_at       timestamptz not null default now(),
  add column updated_by_tg_id bigint;

alter table public.client_locations
  add column active           boolean not null default true,
  add column updated_at       timestamptz not null default now(),
  add column updated_by_tg_id bigint;

alter table public.client_options
  add column updated_at       timestamptz not null default now(),
  add column updated_by_tg_id bigint;

comment on column public.clients.created_by_tg_id is 'Telegram id админа, создавшего клиента; null — заведён через SQL';
comment on column public.clients.updated_at is 'Последняя правка в админке; защита от одновременной правки';
comment on column public.clients.updated_by_tg_id is 'Telegram id админа, правившего последним';
comment on column public.client_locations.active is 'false — точка отключена: в форме заказа её нет, заказы с ней остаются';

-- leads --------------------------------------------------------------------------------------------

-- `client_id` без уникальности: от одного клиента бывает несколько заявок.
-- `tg_chat_id` и `tg_message_id` — где лежит карточка заявки, чтобы дописать в неё клиента (P-53).
alter table public.leads
  add column client_id     uuid references public.clients (id) on delete set null,
  add column tg_chat_id    bigint,
  add column tg_message_id bigint;

create index leads_client_id_idx on public.leads (client_id) where client_id is not null;

comment on column public.leads.client_id is 'Клиент, созданный из этой заявки (ADR-0007)';
comment on column public.leads.tg_message_id is 'Карточка заявки в группе, как orders.tg_message_id';

-- Создание клиента ------------------------------------------------------------------------------

-- Клиент, контакты, точки и опция с тарифом — в одной транзакции: клиента без контакта или тарифа
-- не бывает. Значения проверяет и нормализует сервер (lib/clients); здесь — только то, что нельзя
-- проверить заранее: состояние заявки и каталога.
--
-- p = {
--   client:    { id, type, name, ico, email, phone, default_payment_method },
--   contacts:  [{ name, phone, email }],
--   locations: [{ id, name, address, latitude, longitude, contact_name, contact_phone }],
--   option:    { slug, tariff_kind, tariff_params, form_defaults },
--   lead_id, created_by_tg_id
-- }
--
-- `client.id` и `locations[].id` выдаёт форма: по первому узнаётся повторная отправка (двойное
-- нажатие, потерянный ответ), на вторые ссылаются цены по точкам и точка забора по умолчанию.
create function public.admin_create_client(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client    jsonb  := p -> 'client';
  v_option    jsonb  := p -> 'option';
  v_admin     bigint := (p ->> 'created_by_tg_id')::bigint;
  v_lead_id   uuid   := (p ->> 'lead_id')::uuid;
  v_client_id uuid   := (p -> 'client' ->> 'id')::uuid;
  v_option_id uuid;
  v_lead      public.leads;
begin
  insert into public.clients (
    id, type, name, ico, email, phone, default_payment_method, status, created_by_tg_id, updated_by_tg_id
  )
  values (
    v_client_id, v_client ->> 'type', v_client ->> 'name', v_client ->> 'ico', v_client ->> 'email',
    v_client ->> 'phone', v_client ->> 'default_payment_method', 'active', v_admin, v_admin
  )
  on conflict (id) do nothing;
  if not found then
    return v_client_id;
  end if;

  if v_lead_id is not null then
    -- Блокировка строки: два админа, создающие клиента из одной заявки, встают в очередь.
    select * into v_lead from public.leads where id = v_lead_id for update;
    if not found then
      raise exception 'lead_not_found';
    end if;
    if v_lead.kind <> 'question' then
      raise exception 'lead_not_question';
    end if;
    if v_lead.client_id is not null then
      raise exception 'lead_already_linked';
    end if;
    update public.leads set client_id = v_client_id where id = v_lead_id;
  end if;

  if coalesce(jsonb_array_length(p -> 'contacts'), 0) = 0 then
    raise exception 'contacts_required';
  end if;

  -- now() одинаков для всей транзакции, а списки сортируются по created_at: порядок из формы
  -- сохраняет сдвиг на миллисекунду.
  insert into public.client_contacts (client_id, created_at, name, phone, email, updated_by_tg_id)
  select v_client_id, now() + t.ord * interval '1 millisecond',
         t.item ->> 'name', t.item ->> 'phone', t.item ->> 'email', v_admin
  from jsonb_array_elements(p -> 'contacts') with ordinality as t (item, ord);

  insert into public.client_locations (
    id, client_id, created_at, name, address, latitude, longitude, contact_name, contact_phone, updated_by_tg_id
  )
  select (t.item ->> 'id')::uuid, v_client_id, now() + t.ord * interval '1 millisecond',
         t.item ->> 'name', t.item ->> 'address',
         (t.item ->> 'latitude')::double precision, (t.item ->> 'longitude')::double precision,
         t.item ->> 'contact_name', t.item ->> 'contact_phone', v_admin
  from jsonb_array_elements(coalesce(p -> 'locations', '[]'::jsonb)) with ordinality as t (item, ord);

  select o.id into v_option_id
  from public.service_options o
  where o.slug = v_option ->> 'slug' and o.client_id is null and o.active;
  if v_option_id is null then
    raise exception 'option_unavailable';
  end if;

  insert into public.client_options (
    client_id, option_id, tariff_kind, tariff_params, form_defaults, updated_by_tg_id
  )
  values (
    v_client_id, v_option_id, v_option ->> 'tariff_kind', v_option -> 'tariff_params',
    coalesce(v_option -> 'form_defaults', '{}'::jsonb), v_admin
  );

  return v_client_id;
end;
$$;

revoke execute on function public.admin_create_client(jsonb) from public, anon, authenticated;
grant execute on function public.admin_create_client(jsonb) to service_role;

comment on function public.admin_create_client(jsonb) is
  'Атомарное создание клиента из админки (ADR-0007 §3). Повтор с тем же client.id возвращает уже созданного';
