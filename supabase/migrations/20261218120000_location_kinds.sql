-- Тип точки клиента: забор и/или приём (решение владельца 2026-12-18, P-56). Своз: клиент выбирает
-- пункт приёма в «Куда». Один заказ — один забор и одна доставка. Только расширение схемы
-- (ADR-0002, дополнение): прежние точки становятся точками забора, код `main` колонки не читает.

alter table public.client_locations
  add column is_pickup boolean not null default true,
  add column is_dropoff boolean not null default false,
  add constraint client_locations_kind_check check (is_pickup or is_dropoff);

comment on column public.client_locations.is_pickup is 'Точка забора: её выбирают в «Откуда», по ней тариф может давать свою цену';
comment on column public.client_locations.is_dropoff is 'Пункт приёма: его выбирают в «Куда» (своз)';

-- Создание клиента ------------------------------------------------------------------------------

-- К версии из `lead_stages_location_note` добавлены `locations[].is_pickup` и `is_dropoff`. Без них
-- (прежний код) — точка забора, как раньше. Остальное без изменений. `create or replace` сохраняет
-- права: вызывать функцию может только `service_role`.
create or replace function public.admin_create_client(p jsonb)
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
    update public.leads
    set client_id = v_client_id, status = 'signed',
        handled_by_tg_id = v_admin, handled_by_name = p ->> 'created_by_name', handled_at = now()
    where id = v_lead_id;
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
    id, client_id, created_at, name, address, latitude, longitude, contact_name, contact_phone, note,
    is_pickup, is_dropoff, updated_by_tg_id
  )
  select (t.item ->> 'id')::uuid, v_client_id, now() + t.ord * interval '1 millisecond',
         t.item ->> 'name', t.item ->> 'address',
         (t.item ->> 'latitude')::double precision, (t.item ->> 'longitude')::double precision,
         t.item ->> 'contact_name', t.item ->> 'contact_phone', t.item ->> 'note',
         coalesce((t.item ->> 'is_pickup')::boolean, true), coalesce((t.item ->> 'is_dropoff')::boolean, false),
         v_admin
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
