# Клиенты: как завести и поправить

> Клиентов заводят админы в Mini App служебного бота (ADR-0007). SQL ниже — **запасной путь**: до выпуска админки в `main` (шаг 3В, [launch.md](launch.md#выпуск-админки-клиентов-шаг-3в)) и для того, чего в админке пока нет. Правка клиента в админке — шаг 4; до него правка — SQL, п. 7.

## 0. Через бота

1. Личка служебного бота → `/client` → «➕ Новый клиент». Из заявки на сотрудничество: «📋 Открыть заявку» под вопросом в чате менеджера → «Сделать клиентом» — имя, телефон и email первого контакта подставятся.
2. **Клиент:** «Кто это» (компания / частное лицо), IČO (у компании обязателен; «Заполнить название по IČO» спросит ARES), название, общий телефон и email, расчёт (по счёту / наличными). Клиент создаётся активным: может заказывать сразу после входа в клиентский бот.
3. **Контакты** — люди, которые будут заказывать в клиентском боте: имя, телефон, email.
4. **Точки:** название, «Что здесь» — «Забираем отсюда» и/или «Привозим сюда» (пункт приёма), хотя бы одно; адрес (обычный текст), кто на месте и его телефон, заметка (её видят только админы). Клиенту-депо, к которому возим, нужен пункт приёма.
5. **Тариф «Доставка по городу»:** цены по слотам или одна цена; пустая цена слота — базовая (подсказка под полем). Свои цены точки и «Откуда забирать по умолчанию» — только у точек забора.
6. Сводка → «Создать клиента». В чат менеджера уйдёт «👤 Новый клиент: …» без телефонов и адресов.
7. Приглашение контакту — «✉️ Пригласить» под контактом в карточке клиента: ссылка придёт тебе в личку служебного бота, перешли её клиенту. Или, как раньше, `/invite`.
8. **Ещё услуга — «➕ Услуга»** в карточке клиента (ADR-0008 §8). «Забор»: название «Забор»; в «Точки в этой услуге» у точки клиента — «Привозим сюда — «Куда»»; свой тариф; «Куда привозить по умолчанию» — эта точка. Роль точки действует только в этой услуге (P-59): в доставке по городу та же точка остаётся «Откуда». Клиент увидит услугу в «Новый заказ» рядом с доставкой по городу.
9. **Выкуп** — поля «Комиссия за выкуп» и «Лимит выкупа» в тарифе (есть и в новом клиенте, и в «➕ Услуга»): оба или ни одного. С ними в заказе появляется галочка «Выкуп»: клиент указывает сумму к оплате в точке (не больше лимита) и номер заказа. Комиссия входит в цену, сумма выкупа — отдельно, «к возмещению».
10. **Точки в карточке клиента** (шаг 4):
    - «➕ Точка» — те же поля, что в новом клиенте. Новая точка сразу появляется в услугах без своих ролей точек, например в «Доставке по городу». В услугу из «➕ Услуга» её добавляют в самой услуге (п. 11).
    - «✏️ Изменить» — название, адрес, кто на месте, заметка и «Что здесь». Сняла «Забираем отсюда» — при сохранении из «Доставки по городу» (и других услуг без своих ролей точек) уберутся своя цена этой точки и «Откуда по умолчанию»; сняла «Привозим сюда» — «Куда по умолчанию». Форма заранее пишет, что именно уберётся. В услугах из «➕ Услуга» роль точки не меняется.
    - Если точку успел изменить другой админ, будет «Данные изменил другой админ» — открой карточку заново.
    - «Отключить» (с подтверждением) — точки нет в форме заказа ни в одной услуге и в «по умолчанию»; заказ на неё из открытой раньше формы отклоняется. Цены точки в тарифе остаются, «Включить» возвращает всё как было. Прошлые заказы не меняются.
11. **Услуги в карточке клиента** (шаг 4):
    - «✏️ Изменить» у услуги — название, «Откуда» / «Куда» у каждой точки (только в услуге из «➕ Услуга»; в «Доставке по городу» это флажки «Что здесь» у точек), тариф, выкуп, «по умолчанию». Новые цены — со следующего заказа, прошлые заказы хранят свою цену; новое название видно и в прошлых заказах.
    - Отключённая точка в форме услуги — с пометкой «(отключена)»: её роль и цены сохраняются до включения.
    - «Отключить» (с подтверждением) — услуги нет в «Новый заказ», заказ из открытой раньше формы отклоняется. «Включить» возвращает как было.
    - Чужая правка после открытия формы — «Данные изменил другой админ», открой заново.
12. **«Задача»** (P-62) — «➕ Услуга» → «Форма заказа: Задача», название. Тарифа и ролей точек нет: клиент описывает задачу, маршрут, машину и время, прикладывает фото и видео, а цену назначает менеджер. После заказа в чат менеджера приходит «💬 Нужна цена: заказ №N». В части 1 цену назначают SQL-ом, страница заказа — в части 2. У такой услуги «✏️ Изменить» меняет только название.

## SQL — запасной путь

> Выполняются в Supabase → SQL Editor.
> ⚠️ Репозиторий публичный: реальные данные клиентов подставляй только в SQL Editor и не сохраняй в этом файле.
> ⚠️ База общая для прода и Preview: изменения действуют сразу.
> ⚠️ Нужна миграция `20261215210000_client_admin`. `updated_at = now()` в сниппетах правки не убирай: по нему открытая у админа форма узнаёт, что данные уже изменились, и не затирает их.

Выполняй по одному блоку: SQL Editor показывает результат только последнего запроса. `id` из ответа нужен в следующих блоках.

## 1. Клиент

**Компания** (IČO — 8 цифр, обязательно):

```sql
insert into public.clients (type, name, ico, email, phone, default_payment_method, status)
values ('company', '<название>', '<ico>', '<email>', '<телефон>', 'invoice', 'active')
returning id;
```

**Частное лицо:**

```sql
insert into public.clients (type, name, email, phone, default_payment_method, status)
values ('person', '<название>', '<email>', '<телефон>', 'cash', 'active')
returning id;
```

- `default_payment_method`: `invoice` (счёт) или `cash` (наличные). Клиент видит его в форме, но не меняет.
- `status`: `active` — может заказывать, `blocked` — заблокирован. Если не указать, будет `pending`, и заказывать клиент не сможет.
- Телефон — в формате `+420777123456`. Необязательные `email` и `phone` можно убрать из обоих списков.

## 2. Контакт — человек, который заказывает

Вход в клиентский бот идёт через контакт. Для теста контактом клиента 1 можно указать себя.

```sql
insert into public.client_contacts (client_id, name, phone, email)
values ('<client_id>', '<имя>', '<телефон>', '<email>')
returning id;
```

На `email` контакта придут письма о статусах заказа: без него клиент получит только сообщения в боте.

## 3. Точка клиента

Необязательно. Нужна, если клиент забирает отправления из постоянного места, цена зависит от точки или клиент свозит отправления в свой пункт приёма (депо).

```sql
-- Необязательно: note — заметка, которую видят только админы.
-- Без is_pickup / is_dropoff — точка забора («Откуда»). Пункт приёма («Куда»): is_pickup = false, is_dropoff = true.
insert into public.client_locations (client_id, name, address, contact_name, contact_phone)
values ('<client_id>', '<название точки>', '<адрес>', '<имя на точке>', '<телефон>')
returning id;
```

**Тип точки** (миграция `20261218120000_location_kinds`): хотя бы один флаг должен быть `true`. Своя цена в тарифе и `form_defaults.pickupLocationId` работают только у точек забора.

```sql
update public.client_locations set is_pickup = false, is_dropoff = true, updated_at = now() where id = '<location_id>';
```

## 4. Подключить «Доставку по городу»

Тариф `slot_table`: цена по слотам. Слаги слотов: `express`, `slot_3h`, `slot_day`. Цены ниже — пример.

```sql
insert into public.client_options (client_id, option_id, tariff_kind, tariff_params)
select '<client_id>'::uuid, id, 'slot_table',
  '{"default": {"express": 220, "slot_3h": 170, "slot_day": 140}}'::jsonb
from public.service_options
where slug = 'city_delivery'
returning id;
```

Цена ищется так: точка × слот → `default` × слот → базовая цена слота из `delivery_slots`. Поэтому слот можно не указывать: тогда действует базовая цена.

**Одна цена на все слоты** (фикс для партнёра): в том же запросе замени `'slot_table'` на `'flat'`, а JSON на `'{"price": 200}'::jsonb`. Рабочие часы и прошедшее время проверяются так же.

**Своя цена на точке** (`byLocation`, необязательно):

```sql
update public.client_options
set tariff_params = '{
  "default": {"express": 220, "slot_3h": 170, "slot_day": 140},
  "byLocation": {"<location_id>": {"express": 200}}
}'::jsonb,
    updated_at = now()
where client_id = '<client_id>'
  and option_id = (select id from public.service_options where slug = 'city_delivery');
```

**Фиксированная точка забора** (предзаполнение формы, необязательно):

```sql
update public.client_options
set form_defaults = '{"pickupLocationId": "<location_id>"}'::jsonb,
    updated_at = now()
where client_id = '<client_id>'
  and option_id = (select id from public.service_options where slug = 'city_delivery');
```

**Если тариф заполнен с ошибкой**, заказ не создаётся: клиент видит понятную ошибку, а админ получает сообщение. Ошибка — это опечатка в ключе (`by_location`), неизвестный слаг слота (`expres`), цена текстом или отрицательная цена.

## 5. Уникальная опция клиента

Пример: услуга только для одного клиента с одной ценой (тариф `flat`). Форма — та же `city_delivery`. Другому клиенту такую опцию база подключить не даст.

```sql
insert into public.service_options (slug, name, description, form_kind, client_id)
values ('<slug_латиницей>', '<название услуги>', '<описание>', 'city_delivery', '<client_id>')
returning id;
```

```sql
insert into public.client_options (client_id, option_id, tariff_kind, tariff_params)
values ('<client_id>', '<option_id>', 'flat', '{"price": 500}'::jsonb)
returning id;
```

## 6. Что видит клиент

**Опции и тарифы.** `available = true` — опция видна в боте:

```sql
select coalesce(co.custom_name, so.name) as option,
       co.active and so.active and c.status = 'active' as available,
       c.status as client_status,
       so.form_kind,
       co.tariff_kind,
       co.tariff_params,
       co.form_defaults
from public.client_options co
join public.service_options so on so.id = co.option_id
join public.clients c on c.id = co.client_id
where co.client_id = '<client_id>'
order by co.display_order, so.display_order;
```

**Контакты и точки:**

```sql
select 'контакт' as kind, name, status as details, telegram_user_id is not null as telegram_linked
from public.client_contacts
where client_id = '<client_id>'
union all
select 'точка', name, address, null
from public.client_locations
where client_id = '<client_id>';
```

## 7. Частые изменения

**Новые цены** — теперь «✏️ Изменить» у услуги (п. 11). SQL на крайний случай; цены действуют со следующего заказа, старые заказы хранят свою цену:

```sql
update public.client_options
set tariff_params = '{"default": {"express": 230, "slot_3h": 175, "slot_day": 145}}'::jsonb,
    updated_at = now()
where client_id = '<client_id>'
  and option_id = (select id from public.service_options where slug = 'city_delivery');
```

**Заблокировать клиента** (заказы создавать нельзя, история сохраняется):

```sql
update public.clients set status = 'blocked', updated_at = now() where id = '<client_id>';
```

**Отключить опцию у клиента** — теперь кнопкой в карточке (п. 11). SQL на крайний случай:

```sql
update public.client_options
set active = false, updated_at = now()
where client_id = '<client_id>'
  and option_id = (select id from public.service_options where slug = 'city_delivery');
```

**Отключить точку** — теперь кнопкой в карточке клиента (п. 10). SQL на крайний случай; в форме заказа точки не будет, старые заказы не меняются:

```sql
update public.client_locations set active = false, updated_at = now() where id = '<location_id>';
```

**Кто и когда менял клиента** (`null` — через SQL):

```sql
select name, status, created_at, created_by_tg_id, updated_at, updated_by_tg_id
from public.clients
where id = '<client_id>';
```

## 8. Проверки пилота и уборка

**Битый тариф (проверка из приёмки).** Сначала сохрани текущее значение:

```sql
select id, tariff_params from public.client_options where client_id = '<client_id>';
```

Впиши опечатку в слаг слота — тариф станет битым:

```sql
update public.client_options
set tariff_params = '{"default": {"expres": 220}}'::jsonb
where id = '<client_option_id>';
```

Клиент при заказе увидит ошибку, а в группу придёт сообщение. После проверки верни сохранённое значение:

```sql
update public.client_options
set tariff_params = '<сохранённый JSON>'::jsonb
where id = '<client_option_id>';
```

**Удалить тестовые заказы перед запуском.** Сначала посмотри, что удалится:

```sql
select number, created_at, price, from_address, to_address
from public.orders
where created_via = 'bot'
order by created_at;
```

Затем удали заказы, созданные до запуска, вместе с их уведомлениями (у `notifications` нет внешнего ключа, сами они не удалятся; отказы курьеров `order_declines` удалятся с заказом). Оба запроса — одним запуском:

```sql
delete from public.notifications
where entity = 'order'
  and entity_id in (select id from public.orders
                    where created_via = 'bot' and created_at < '<дата и время запуска, например 2026-12-20 00:00+01>');

delete from public.orders
where created_via = 'bot' and created_at < '<та же дата>';
```

Если `delete` из `orders` падает с `payments_order_id_fkey`, у тестового заказа есть платёж — напиши агенту, не удаляй платежи вслепую.

**Отвязать свой Telegram от тестового контакта** (иначе после запуска клиентский бот узнает тебя как этого клиента):

```sql
update public.client_contacts set telegram_user_id = null where telegram_user_id = <твой Telegram ID>;
```

Тестового клиента целиком — заблокировать (§7), а не удалять: удалению мешают его заказы.

Номера заказов после удаления не переиспользуются: следующий заказ получит следующий номер.
