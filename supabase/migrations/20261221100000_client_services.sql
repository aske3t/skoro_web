-- Услуги клиента из админки (ADR-0008 §8). Только расширение схемы (ADR-0002): новая функция,
-- код `main` её не вызывает. Данных клиентов здесь нет.

-- Каждая заведённая услуга — уникальная опция клиента: строка `service_options` с его `client_id`,
-- своим названием и видом формы, плюс `client_options` с тарифом. Так у клиента бывает несколько
-- услуг одной формы («Доставка по городу» и «Забор») без конфликта `unique (client_id, option_id)`.
-- Значения проверяет и нормализует сервер (lib/clients/service.ts); здесь — только клиент.
--
-- p = {
--   client_id,
--   service: { id, name, form_kind },
--   option:  { tariff_kind, tariff_params, form_defaults },
--   created_by_tg_id
-- }
--
-- `service.id` выдаёт форма: по нему узнаётся повторная отправка (двойное нажатие, потерянный ответ).
create function public.admin_add_client_service(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client_id  uuid   := (p ->> 'client_id')::uuid;
  v_service_id uuid   := (p -> 'service' ->> 'id')::uuid;
  v_admin      bigint := (p ->> 'created_by_tg_id')::bigint;
  v_option     jsonb  := p -> 'option';
  v_order      integer;
begin
  -- Блокировка клиента: две услуги, добавленные одновременно, не получат один порядковый номер.
  perform 1 from public.clients where id = v_client_id for update;
  if not found then
    raise exception 'client_not_found';
  end if;

  -- Slug нужен каталогу и уникален; у уникальной опции он служебный и выводится из id.
  insert into public.service_options (id, slug, name, form_kind, client_id)
  values (
    v_service_id, 'c_' || replace(v_service_id::text, '-', ''),
    p -> 'service' ->> 'name', p -> 'service' ->> 'form_kind', v_client_id
  )
  on conflict (id) do nothing;
  if not found then
    return v_service_id;
  end if;

  -- Новая услуга — в конце списка «Новый заказ».
  select coalesce(max(o.display_order), 0) + 1 into v_order
  from public.client_options o
  where o.client_id = v_client_id;

  insert into public.client_options (
    client_id, option_id, tariff_kind, tariff_params, form_defaults, display_order, updated_by_tg_id
  )
  values (
    v_client_id, v_service_id, v_option ->> 'tariff_kind', v_option -> 'tariff_params',
    coalesce(v_option -> 'form_defaults', '{}'::jsonb), v_order, v_admin
  );

  return v_service_id;
end;
$$;

revoke execute on function public.admin_add_client_service(jsonb) from public, anon, authenticated;
grant execute on function public.admin_add_client_service(jsonb) to service_role;

comment on function public.admin_add_client_service(jsonb) is
  'Услуга клиента из админки (ADR-0008 §8): уникальная опция и тариф атомарно. Повтор с тем же service.id возвращает уже созданную';
