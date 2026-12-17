-- Админка клиентов, шаг 3 (решения владельца 2026-12-17, P-54, P-55). Только расширение схемы
-- (ADR-0002, дополнение): код `main` новых статусов не ставит и заметку не читает.

-- Заметка по точке ------------------------------------------------------------------------------

alter table public.client_locations
  add column note text check (char_length(note) <= 1000);

comment on column public.client_locations.note is 'Заметка админов по точке; клиент и курьер её не видят';

-- Статусы вопросов с сайта --------------------------------------------------------------------------

-- Заявка на доставку: new → in_progress | spam, как раньше.
-- Вопрос (`kind = 'question'`): new → deciding ⇄ declined; signed — из него создан клиент.
-- Прежние значения остаются: список только расширен.
alter table public.leads
  drop constraint leads_status_check,
  add constraint leads_status_check
    check (status in ('new', 'in_progress', 'done', 'spam', 'deciding', 'declined', 'signed'));

comment on column public.leads.handled_at is 'Когда заявку взяли в работу, пометили спамом или сменили статус вопроса';

-- Создание клиента ------------------------------------------------------------------------------

-- К версии из `client_admin` добавлены: `locations[].note`; заявка в той же транзакции становится
-- `signed` с именем админа (`created_by_name`). Остальное без изменений. `create or replace`
-- сохраняет права: вызывать функцию может только `service_role`.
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
    id, client_id, created_at, name, address, latitude, longitude, contact_name, contact_phone, note, updated_by_tg_id
  )
  select (t.item ->> 'id')::uuid, v_client_id, now() + t.ord * interval '1 millisecond',
         t.item ->> 'name', t.item ->> 'address',
         (t.item ->> 'latitude')::double precision, (t.item ->> 'longitude')::double precision,
         t.item ->> 'contact_name', t.item ->> 'contact_phone', t.item ->> 'note', v_admin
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
