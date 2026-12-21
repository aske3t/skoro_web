-- Правка точки клиента из админки (шаг 4, ADR-0007 §3, P-56). Только расширение схемы (ADR-0002):
-- новая функция, код `main` её не вызывает. Данных клиентов здесь нет.

-- Точка и тариф — одной транзакцией. Снят «Забираем отсюда» — у услуг клиента без своих ролей
-- точек (P-59: нет ключа `form_defaults.points`) уходят своя цена этой точки
-- (`tariff_params.byLocation`) и «Откуда по умолчанию» (`form_defaults.pickupLocationId`): цена
-- считается по точке забора, а иначе тариф ссылался бы на точку, которой в «Откуда» нет. Снят
-- «Привозим сюда» — уходит «Куда по умолчанию» (`form_defaults.deliveryLocationId`). Услуги со
-- своими ролями точек не трогаются: роль точки задаётся в самой услуге. Изменённым опциям
-- обновляется `updated_at`: чужая правка тарифа по старой форме получит `conflict`.
--
-- Значения проверяет и нормализует сервер (lib/clients/location.ts); здесь — только строка в базе.
--
-- p = {
--   client_id, location_id,
--   updated_at,   -- когда форма загрузила точку; другое значение в базе — правка другого админа
--   location: { name, address, contact_name, contact_phone, note, is_pickup, is_dropoff },
--   updated_by_tg_id
-- }
--
-- Возвращает новое `updated_at` точки. Ошибки: `location_not_found` (нет такой точки у клиента),
-- `conflict`.
create function public.admin_update_location(p jsonb)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_location_id uuid        := (p ->> 'location_id')::uuid;
  v_client_id   uuid        := (p ->> 'client_id')::uuid;
  v_admin       bigint      := (p ->> 'updated_by_tg_id')::bigint;
  v_location    jsonb       := p -> 'location';
  v_is_pickup   boolean     := (p -> 'location' ->> 'is_pickup')::boolean;
  v_is_dropoff  boolean     := (p -> 'location' ->> 'is_dropoff')::boolean;
  v_key         text        := (p ->> 'location_id');
  v_now         timestamptz := now();
  v_loaded_at   timestamptz;
begin
  -- Блокировка строки: второй админ ждёт первого и затем видит его `updated_at`.
  select l.updated_at into v_loaded_at
  from public.client_locations l
  where l.id = v_location_id and l.client_id = v_client_id
  for update;
  if not found then
    raise exception 'location_not_found';
  end if;
  -- `is distinct from`: без `updated_at` в запросе — тоже конфликт, а не правка вслепую.
  if v_loaded_at is distinct from (p ->> 'updated_at')::timestamptz then
    raise exception 'conflict';
  end if;

  update public.client_locations
  set name             = v_location ->> 'name',
      address          = v_location ->> 'address',
      contact_name     = v_location ->> 'contact_name',
      contact_phone    = v_location ->> 'contact_phone',
      note             = v_location ->> 'note',
      is_pickup        = v_is_pickup,
      is_dropoff       = v_is_dropoff,
      updated_at       = v_now,
      updated_by_tg_id = v_admin
  where id = v_location_id;

  if not v_is_pickup then
    update public.client_options o
    set tariff_params    = o.tariff_params #- array['byLocation', v_key],
        form_defaults    = case
                             when o.form_defaults ->> 'pickupLocationId' = v_key then o.form_defaults - 'pickupLocationId'
                             else o.form_defaults
                           end,
        updated_at       = v_now,
        updated_by_tg_id = v_admin
    where o.client_id = v_client_id
      and not (o.form_defaults ? 'points')
      and (
        (jsonb_typeof(o.tariff_params -> 'byLocation') = 'object' and o.tariff_params -> 'byLocation' ? v_key)
        or o.form_defaults ->> 'pickupLocationId' = v_key
      );
  end if;

  if not v_is_dropoff then
    update public.client_options o
    set form_defaults    = o.form_defaults - 'deliveryLocationId',
        updated_at       = v_now,
        updated_by_tg_id = v_admin
    where o.client_id = v_client_id
      and not (o.form_defaults ? 'points')
      and o.form_defaults ->> 'deliveryLocationId' = v_key;
  end if;

  return v_now;
end;
$$;

revoke execute on function public.admin_update_location(jsonb) from public, anon, authenticated;
grant execute on function public.admin_update_location(jsonb) to service_role;

comment on function public.admin_update_location(jsonb) is
  'Правка точки клиента из админки (ADR-0007 §3, P-56): точка и чистка тарифа при снятом типе атомарно; чужая правка — conflict';
