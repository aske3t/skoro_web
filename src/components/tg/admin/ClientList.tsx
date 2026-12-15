"use client";

import Link from "next/link";
import { useState } from "react";
import { loadClients } from "@/lib/clients/actions";
import { filterClients, type ClientListItem } from "@/lib/clients/view";
import { AdminError, useAdminData } from "./AdminShell";
import { CLIENT_STATUS_LABEL, TYPE_LABEL } from "./labels";
import { cardClass, focusClass, Hint, hintClass, StatusMark } from "./ui";

const contactsForm = new Intl.PluralRules("ru");
const CONTACTS: Record<string, string> = { one: "контакт", few: "контакта", many: "контактов", other: "контакта" };
const contactsLabel = (n: number) => `${n} ${CONTACTS[contactsForm.select(n)]}`;

export function ClientList() {
  const state = useAdminData(loadClients);
  if (!state) return <Hint>Загружаем клиентов…</Hint>;
  if (state.status === "error") return <AdminError code={state.code} />;
  return <Loaded clients={state.clients} />;
}

function Loaded({ clients }: { clients: ClientListItem[] }) {
  const [query, setQuery] = useState("");
  const found = filterClients(clients, query);

  return (
    <>
      <header className="mb-4 flex items-baseline justify-between gap-3">
        <h1 className="text-xl font-semibold">Клиенты</h1>
        <p className={`text-sm ${hintClass}`}>{query.trim() ? `${found.length} из ${clients.length}` : clients.length}</p>
      </header>
      <Link
        href="/tg/admin/clients/new"
        className={`mb-3 flex w-full items-center justify-center rounded-full bg-[var(--tg-theme-button-color,#2481cc)] px-6 py-3 text-[15px] font-medium text-[var(--tg-theme-button-text-color,#ffffff)] ${focusClass}`}
      >
        Новый клиент
      </Link>
      {clients.length === 0 ? (
        <Hint>Клиентов пока нет.</Hint>
      ) : (
        <>
          <label className="sr-only" htmlFor="client-search">
            Поиск по названию или IČO
          </label>
          <input
            id="client-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Название или IČO"
            autoComplete="off"
            className={`mb-3 block w-full px-4 py-3 text-base placeholder:text-[var(--tg-theme-hint-color,#707579)] ${cardClass} ${focusClass}`}
          />
          {found.length === 0 ? (
            <Hint>Никого не нашли. Проверьте название или IČO.</Hint>
          ) : (
            <ul className="space-y-2">
              {found.map((client) => (
                <li key={client.id}>
                  <Link href={`/tg/admin/clients/${client.id}`} prefetch={false} className={`block px-4 py-3 ${cardClass} ${focusClass}`}>
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 break-words font-medium">{client.name}</span>
                      {client.status !== "active" && (
                        <StatusMark>{CLIENT_STATUS_LABEL[client.status] ?? client.status}</StatusMark>
                      )}
                    </span>
                    <span className={`mt-0.5 block text-sm ${hintClass}`}>
                      {[TYPE_LABEL[client.type] ?? client.type, client.ico && `IČO ${client.ico}`, contactsLabel(client.contacts)]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
