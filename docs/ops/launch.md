# Запуск пилота клиентского бота (шаг 6)

> Для владельца. Шаг 6 из [плана пилота](../tasks/bot-client-pilot.md), правила релиза — [CURRENT §8](../architecture/CURRENT.md).
> Порядок важен: переменные в Vercel — до сборки `main`, планировщик — после неё, уборка — после проверки.

**Секреты** (токены, секреты вебхуков, `CRON_SECRET`) не присылай в чат и не коммить.

## 0. До релиза

- [ ] Части Б и В шага 5.3 проверены на dev-ботах, сборка Preview последнего коммита ветки — success.
- [ ] Vercel → тариф **Pro**: Hobby — только для некоммерческих проектов.
- [ ] Шаблоны сайта скрыты (сделано агентом): страницы услуг, «Для физлиц», «Страховка», «Договор» отвечают 404, пока в них нет текста; в футере нет их ссылок, подписки, блога, языков и юридических пунктов без адреса. Текст впишешь — страница и ссылка вернутся сами (`src/lib/services.ts`, `src/lib/personal.ts`, `src/lib/trust-pages.ts`, `src/lib/newsletter/consent.ts`).

## 1. Боевой клиентский бот

1. @BotFather → `/newbot`, username оканчивается на `bot`. Токен сохрани.
2. Профиль — черновики ниже, правь как хочешь: `/setname`, `/setabouttext`, `/setdescription`, `/setuserpic` (логотип).

| Поле | Лимит | Черновик |
|---|---|---|
| Имя | 64 | Skoro — курьер в Брно |
| About (в профиле) | 120 | Заказы курьерской службы Skoro для клиентов. Подключение по приглашению. |
| Description (до первого `/start`) | 512 | Бот Skoro для клиентов: оформить доставку по Брно, посмотреть свои заказы и получать их статусы. Подключение — по ссылке-приглашению от менеджера. Нет приглашения? Напишите нам: <контакт менеджера>. |

## 2. Чат менеджера на проде

1. Создай группу менеджера (например, «Skoro · Менеджер»), добавь в неё **боевого служебного бота** и админов. Настройки группы меняй сразу: Telegram может сменить её ID.
2. ID группы: у боевого служебного бота вебхук стоит на проде, `getUpdates` с его токеном не сработает, а снимать вебхук нельзя. Добавь в группу ещё **dev-служебного бота** и узнай ID через него, как в [telegram-dev.md, п. 2](telegram-dev.md#2-тестовая-группа) (сними его вебхук, `getUpdates`, поставь обратно). Потом dev-бота из группы удали.

## 3. Переменные Vercel — Production

Vercel → Settings → Environment Variables. Записи только на **Production**: записи Preview ветки `feature/bot-clients` не трогай.

| Переменная | Значение |
|---|---|
| `TELEGRAM_CLIENT_BOT_TOKEN` | токен из п. 1 (Sensitive) |
| `TELEGRAM_CLIENT_WEBHOOK_SECRET` | новый: `openssl rand -hex 32`, не равен `TELEGRAM_WEBHOOK_SECRET` (Sensitive) |
| `TELEGRAM_CLIENT_BOT_USERNAME` | username из п. 1 без `@` |
| `APP_URL` | `https://skorouvas.cz` — без секрета обхода |
| `TELEGRAM_COURIER_IDS` | ID курьеров через запятую |
| `TELEGRAM_ADMIN_CHAT_ID` | ID группы из п. 2 |
| `CRON_SECRET` | то же значение, что `cron_secret` в Vault (Sensitive) |

Проверь, что на Production уже есть: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_ADMIN_IDS`, `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `SUPABASE_SECRET_KEY`.

## 4. Релиз

1. PR `feature/bot-clients` → `dev`, влить.
2. PR `dev` → `main`, влить. Vercel соберёт Production — дождись **Ready**.
3. Если переменные п. 3 заводил после этой сборки — Redeploy последней сборки `main`.

## 5. Планировщик → прод

Supabase → SQL Editor ([cron.md, п. 3](cron.md)):

```sql
select vault.update_secret(
  (select id from vault.secrets where name = 'orders_cron_url'),
  'https://skorouvas.cz/api/cron/orders'
);
```

Через минуту-две проверь ответы ([cron.md, п. 4](cron.md#4-проверка)): ожидается `200`. С этого момента Preview ветки задачей не обслуживается.

## 6. Вебхук и команды ботов

Из папки `skoro-bot`. Создай рядом с `.env.local` файл `.env.production.local` (в git не попадёт) с боевыми значениями:

```
APP_URL=https://skorouvas.cz
TELEGRAM_BOT_TOKEN=…
TELEGRAM_WEBHOOK_SECRET=…
TELEGRAM_ADMIN_IDS=…
TELEGRAM_CLIENT_BOT_TOKEN=…
TELEGRAM_CLIENT_WEBHOOK_SECRET=…
```

Сначала проверь, что под токенами боевые боты:

```bash
node --env-file=.env.production.local --conditions=react-server scripts/telegram-set-webhook.mts --bot client --info
node --env-file=.env.production.local --conditions=react-server scripts/telegram-set-webhook.mts --bot service --info
```

У служебного должен быть адрес `https://skorouvas.cz/api/telegram/dispatch` — **его вебхук не ставь заново**. Затем:

```bash
node --env-file=.env.production.local --conditions=react-server scripts/telegram-set-webhook.mts --bot client
node --env-file=.env.production.local --conditions=react-server scripts/telegram-bot-commands.mts --bot client
node --env-file=.env.production.local --conditions=react-server scripts/telegram-bot-commands.mts --bot service
```

Команды служебного бота добавят `/invite` админам. Админ, которого скрипт пропустил, пишет боевому служебному боту `/start`, команду запускаешь снова.

После — удали `.env.production.local`.

## 7. Проверка на проде

На тестовом клиенте (он в той же БД):

1. Привязка хранится в БД, а не в боте: если твой Telegram уже привязан к тестовому контакту через dev-бота, боевой клиентский бот узнает тебя сразу — просто `/start`. Иначе: `/invite` в личке боевого служебного бота → ссылка на тестовый контакт → открыть.
2. Боевой клиентский бот → меню → Mini App → заказ.
3. Карточка пришла в группу «Заявки», «✅ Принять» → клиенту сообщение в боте и письмо.
4. Новый заказ без принятия 10 минут → сообщение в чат менеджера.
5. Отмена: «📋 Мои заказы» → «Отменить» (слот, до которого больше часа).

Что-то не так — смотри логи Vercel (Production → Logs) и [Откат](#откат).

## 8. Уборка

SQL — в [clients.md, п. 8](clients.md#8-проверки-пилота-и-уборка):

- [ ] удалить тестовые заказы и их уведомления (дата — момент запуска, после проверки п. 7);
- [ ] отвязать свой Telegram от тестового контакта, тестового клиента заблокировать;
- [ ] перевыпустить секрет обхода Preview (он попадал в чат): Vercel → Deployment Protection → Protection Bypass for Automation → новый; затем обнови `APP_URL` на Preview ветки и в `.env.local`, Redeploy ветки, снова поставь вебхуки dev-ботов ([telegram-dev.md, п. 9](telegram-dev.md#9-вебхуки-dev-ботов)).

## 9. Пилотные клиенты

Заведи клиентов, контакты, точки и опции по [clients.md](clients.md), затем `/invite` в личке боевого служебного бота и отправь ссылки клиентам.

## Откат

- **Сайт:** Vercel → Deployments → прошлая сборка Production → **Instant Rollback**.
- **Клиентский бот:** `node --env-file=.env.production.local --conditions=react-server scripts/telegram-set-webhook.mts --bot client --delete` — бот замолчит.
- **Планировщик:** пауза — [cron.md, п. 5](cron.md#5-пауза-и-возобновление).

---

# Выпуск админки клиентов (шаг 3В)

> Для владельца. Шаг 3В [плана админки](../tasks/client-admin.md#шаг-3в--промежуточный-выпуск-2026-12-20), правила — [ADR-0007 §6, «Порядок выпуска»](../architecture/adr/0007-client-admin-mini-app.md).
> Выпускаются шаги 1–3 админки, статусы вопросов (P-55), тип точки (P-56), «✉️ Пригласить» в карточке клиента, а также «➕ Услуга» («Забор») и выкуп (ADR-0008, P-58). Правки клиента в админке ещё нет — это шаг 4, пока правка через SQL ([clients.md, п. 7](clients.md#7-частые-изменения)).
> **До выпуска:** настоящим клиентам — только точки забора, статусы настоящих вопросов не менять, **услуг и комиссий за выкуп не заводить**: прод на старом коде отклонит тариф с выкупом, и клиент не сможет заказать.
> **Решение до выпуска выкупа** (ADR-0008 §7): кто платит в точке. По умолчанию — деньги компании (наличные или карта у курьера) в пределах лимита клиента.

## А. Миграции

Применяй по порядку те, которых ещё нет: `20261215210000_client_admin`, `20261217100000_lead_stages_location_note`, `20261218100000_lead_notes`, `20261218120000_location_kinds`, `20261221100000_client_services`. Что уже применено — одним запросом в SQL Editor:

```sql
select
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'leads' and column_name = 'client_id')           as client_admin,
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'client_locations' and column_name = 'note')     as lead_stages_location_note,
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'leads' and column_name = 'admin_note')          as lead_notes,
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'client_locations' and column_name = 'is_pickup') as location_kinds,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'admin_add_client_service')                          as client_services;
```

Все пять `true` — миграции на месте. Права новой функции — [db-security.md, §13](../architecture/db-security.md). Миграции только расширяют схему: прод на старом коде с ними работает.

## Б. Проверка на dev-ботах

- [ ] Вопрос с сайта (адрес ветки) → чат менеджера DEV → «📋 Открыть заявку» → «🤔 В решении» с заметкой → «❌ Отказался» только с причиной.
- [ ] Другой вопрос → «Сделать клиентом» → клиент создан, заявка «✍️ Подписан», карточка в чате показывает клиента.
- [ ] Карточка клиента → «✉️ Пригласить» у контакта → ссылка пришла в личку dev-служебного бота, под контактом «приглашение до …». Открыть ссылку с другого аккаунта → после обновления карточки «Telegram подключён».
- [ ] `/client` → «➕ Новый клиент» с точкой забора и пунктом приёма → в клиентском боте заказ в пункт приёма («Куда»). Пункт приёма не предлагается в «Откуда».
- [ ] Карточка клиента → «➕ Услуга»: «Забор», у точки забора клиента — «Привозим сюда — «Куда»», одна цена, «Куда привозить по умолчанию» — эта точка, комиссия и лимит выкупа → в карточке услуга с «Куда: …», «💰 Выкуп» и «Куда по умолчанию».
- [ ] Клиентский бот → «Новый заказ» → видны обе услуги. «Забор»: точка клиента — в «Куда» и уже выбрана, в «Откуда» её нет; галочка «Выкуп» → сумма больше лимита — ошибка; в пределах — цена «доставка + выкуп», в сводке «К возмещению». «Доставка по городу»: та же точка — в «Откуда», галочки «Выкуп» без комиссии нет.
- [ ] Карточка заказа в группе DEV: блоки через разделитель, жирный блок «💰 Выкуп: заплатить X Kč» с номером заказа или брони, «Цена: … (доставка … + комиссия за выкуп …)». «Принять» → письмо клиенту с «Výkup k proplacení».

Замечания — агенту, выпуск после исправлений.

## В. Боевой служебный бот

1. @BotFather → `/newapp` → боевой служебный бот. Черновики, правь как хочешь:

   | Поле | Значение |
   |---|---|
   | Title | Skoro · Клиенты |
   | Description | Клиенты, точки, тарифы и заявки Skoro. Только для админов. |
   | Photo (640×360) | [skoro-clients-640x360.png](skoro-clients-640x360.png) |
   | GIF | `/empty` |
   | Web App URL | `https://skorouvas.cz/tg/admin` — без секрета обхода |
   | Short name | латиница, цифры, `_`, 3–30 знаков, например `clients`. Сменить потом нельзя |

2. Vercel → Environment Variables, **Production**, тип Config:

   | Переменная | Значение |
   |---|---|
   | `TELEGRAM_BOT_USERNAME` | username боевого служебного бота без `@` |
   | `TELEGRAM_ADMIN_APP_NAME` | Short name из п. 1 |

   Без них вопрос придёт без кнопки «📋 Открыть заявку» — найдёшь его на странице «Заявки».

## Г. Релиз

1. PR `feature/bot-clients` → `dev`, влить. Затем PR `dev` → `main`, влить и дождаться **Ready**.
2. Переменные из п. В заводил после этой сборки — Redeploy последней сборки `main`.
3. Команды боевого служебного бота (`/client` в меню админов). `.env.production.local` — как в п. 6 выше, достаточно `TELEGRAM_BOT_TOKEN` и `TELEGRAM_ADMIN_IDS`:

   ```bash
   node --env-file=.env.production.local --conditions=react-server scripts/telegram-bot-commands.mts --bot service
   ```

   После — удали `.env.production.local`.

## Д. Проверка на проде

- [ ] Боевой служебный бот, личка → `/client` → «👥 Клиенты»: список открывается, карточка клиента читается.
- [ ] В карточке пилотного клиента у контакта без Telegram — «✉️ Пригласить» → ссылка пришла в личку боевого служебного бота → переслать клиенту (или открыть самому на тестовом контакте) → в карточке «Telegram подключён».
- [ ] Вопрос с сайта `skorouvas.cz` (от себя) → чат менеджера → «📋 Открыть заявку» → карточка заявки; отказ с причиной «тест».
- [ ] Посторонний (не из `TELEGRAM_ADMIN_IDS`), открыв ссылку на админку, видит «Недостаточно прав».
- [ ] Тестовый клиент → «➕ Услуга» «Забор» с выкупом → заказ с выкупом из клиентского бота → карточка в группе. Тестовый заказ — отменить.

С этого момента ограничения «До выпуска» сняты: пункты приёма, статусы вопросов, услуги и выкуп — для настоящих клиентов.

## Откат админки

- Vercel → Deployments → прошлая сборка Production → **Instant Rollback**. Миграции не откатывать: старый код с ними работает.
- После отката снова действуют ограничения «До выпуска»: старый код не знает типов точек и покажет пункт приёма клиенту в «Откуда». Новых пунктов приёма не заводи; если они уже есть у настоящих клиентов — напиши агенту.
- Старый код отклоняет тариф с выкупом: заказать такую услугу нельзя, менеджеру придёт «тариф заполнен с ошибкой». Услуги с выкупом после отката — напиши агенту: комиссию уберём SQL-ом.
