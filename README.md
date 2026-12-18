# Skoro — Courier & Delivery

Next.js 15 (App Router) + TypeScript + Tailwind CSS + Supabase Auth.

## Brand colors

| Role            | Hex     |
| --------------- | ------- |
| Background      | #1D1425 |
| Section accent  | #B38FB9 |
| Primary / Brand | #925AF4 |

## Setup

```bash
npm install
cp .env.example .env.local   # fill in values, see below
npm run dev
```

Tests: `npm test` (vitest).

## Environment variables

| Variable | Scope | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | public | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | public | Publishable (`sb_publishable_…`) or legacy anon key |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | public | Google Maps Places (calculator address autocomplete) |
| `SUPABASE_SECRET_KEY` | server | Secret key (`sb_secret_…`) or legacy `service_role`. Bypasses RLS; used only in `src/lib/supabase/admin.ts` to write contact form leads |
| `TELEGRAM_BOT_TOKEN` | server | Bot token from @BotFather for new lead notifications |
| `TELEGRAM_CHAT_ID` | server | Group that receives delivery leads (and questions, if `TELEGRAM_ADMIN_CHAT_ID` is empty) |
| `LEAD_IP_SALT` | server | Random string (≥ 32 chars) for hashing client IPs used in rate limiting |
| `TELEGRAM_WEBHOOK_SECRET` | server | Compared against `X-Telegram-Bot-Api-Secret-Token` on incoming webhook requests (see [docs/telegram-bot.md](docs/telegram-bot.md)) |
| `TELEGRAM_ADMIN_IDS` | server | Comma-separated Telegram user ids allowed to act as dispatcher in the staff bot |
| `TELEGRAM_CLIENT_BOT_TOKEN` | server | Client bot token from @BotFather |
| `TELEGRAM_CLIENT_WEBHOOK_SECRET` | server | Compared against `X-Telegram-Bot-Api-Secret-Token` on the client bot webhook. Must differ from `TELEGRAM_WEBHOOK_SECRET` |
| `TELEGRAM_CLIENT_BOT_USERNAME` | server | Client bot username without `@`, used in invite links |
| `APP_URL` | server | Site address for bot webhooks and Mini App buttons; on Preview it carries the deployment protection bypass (see [docs/ops/telegram-dev.md](docs/ops/telegram-dev.md)) |
| `TELEGRAM_COURIER_IDS` | server | Comma-separated Telegram user ids of couriers: they can accept, refuse with a reason and mark their own order delivered |
| `TELEGRAM_ADMIN_CHAT_ID` | server | Manager chat: questions from the site, courier refusals, orders nobody accepted, new clients |
| `CRON_SECRET` | server | Bearer secret of `POST /api/cron/orders`; the same value lives in Supabase Vault as `cron_secret` (see [docs/ops/cron.md](docs/ops/cron.md)) |
| `RESEND_API_KEY` | server | Resend API key (sending access, domain `notify.skorouvas.cz`) for client emails |
| `EMAIL_FROM` | server | Sender, e.g. `SKORO u vás <noreply@notify.skorouvas.cz>` |
| `EMAIL_REPLY_TO` | server | Where client replies go (optional) |

Server variables must never get the `NEXT_PUBLIC_` prefix. Without them the site
still builds and renders; only the contact form submission fails (without
`TELEGRAM_*` leads are still saved, notifications are skipped with a warning).

## Contact form leads

Leads are stored in `public.leads` (migration in `supabase/migrations/`), written
server-side by the `submitLead` server action. RLS is enabled without policies,
so the table is not reachable with the public key.

## Staff Telegram bot

Dispatcher/courier bot running inside this app — see [docs/telegram-bot.md](docs/telegram-bot.md)
for commands, local development (`npm run bot:dev`) and webhook setup.

Open http://localhost:3000

> The landing page renders without Supabase env vars.
> Login / signup / dashboard require a valid Supabase project.
