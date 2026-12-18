-- Трекинг вопросов с сайта (решения владельца 2026-12-18, P-55): заметка к заявке «в решении»
-- и причина отказа. Только расширение схемы (ADR-0002, дополнение): код `main` колонки не читает.

alter table public.leads
  add column admin_note text check (char_length(admin_note) <= 1000),
  add column decline_reason text check (char_length(decline_reason) <= 1000);

comment on column public.leads.admin_note is 'Заметка админов к вопросу «в решении»; видна только в админке';
comment on column public.leads.decline_reason is 'Причина отказа вопроса: обязательна при переводе в declined; видна только в админке';
