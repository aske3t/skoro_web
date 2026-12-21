"use client";

import Link from "next/link";
import { useState, useTransition, type ReactNode } from "react";
import { inviteContact, loadClient } from "@/lib/clients/actions";
import type { ClientAdminErrorCode } from "@/lib/clients/constants";
import type { ClientCardData, ContactView, OptionView, TariffLine } from "@/lib/clients/view";
import { AdminError, useAdminData, useInitData } from "./AdminShell";
import { CLIENT_STATUS_LABEL, CONTACT_STATUS_LABEL, locationKindLabel, PAYMENT_LABEL, TYPE_LABEL } from "./labels";
import { cardClass, focusClass, Hint, hintClass, linkClass, Section, StatusMark, textButton } from "./ui";

const dateFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Prague", dateStyle: "short", timeStyle: "short" });

/** Карточка клиента: просмотр и приглашение контакта. Правка — шаг 4 (docs/tasks/client-admin.md). */
export function ClientCard({ clientId }: { clientId: string }) {
  const state = useAdminData(loadClient, clientId);
  return (
    <>
      <Link href="/tg/admin/clients" className={`mb-3 inline-block rounded py-1 text-[15px] ${linkClass} ${focusClass}`}>
        ← Все клиенты
      </Link>
      {!state && <Hint>Загружаем…</Hint>}
      {state?.status === "error" && <AdminError code={state.code} />}
      {state?.status === "ok" && <Card client={state.client} />}
    </>
  );
}

function Card({ client }: { client: ClientCardData }) {
  return (
    <>
      <header>
        <h1 className="break-words text-xl font-semibold">{client.name}</h1>
        <p className={`mt-0.5 text-sm ${hintClass}`}>{TYPE_LABEL[client.type] ?? client.type}</p>
        {client.status !== "active" && <StatusMark>{CLIENT_STATUS_LABEL[client.status] ?? client.status}</StatusMark>}
      </header>

      <Section title="Данные">
        <dl className={`divide-y divide-[var(--tg-theme-section-separator-color,rgba(127,127,127,0.25))] px-4 ${cardClass}`}>
          {client.ico && <Row label="IČO">{client.ico}</Row>}
          <Row label="Телефон">{client.phone && <Phone value={client.phone} />}</Row>
          <Row label="Email">{client.email}</Row>
          <Row label="Расчёт">{PAYMENT_LABEL[client.paymentMethod] ?? client.paymentMethod}</Row>
        </dl>
      </Section>

      <Section title="Контакты">
        <Items empty="Контактов нет: войти в бот и заказать некому.">
          {client.contacts.map((contact) => (
            <li key={contact.id} className={`px-4 py-3 ${cardClass}`}>
              <Title name={contact.name} mark={contact.status !== "active" && (CONTACT_STATUS_LABEL[contact.status] ?? contact.status)} />
              {contact.phone && <p className="text-[15px]"><Phone value={contact.phone} /></p>}
              <p className="break-words text-[15px]">{contact.email ?? <span className={hintClass}>Нет email: письма о статусах не придут</span>}</p>
              <Telegram contact={contact} clientActive={client.status === "active"} />
            </li>
          ))}
        </Items>
      </Section>

      <Section title="Точки">
        <Items empty="Точек нет: адреса клиент вводит в заказе сам.">
          {client.locations.map((location) => (
            <li key={location.id} className={`px-4 py-3 ${cardClass}`}>
              <Title name={location.name} mark={!location.active && "Отключена"} />
              <p className={`text-sm ${hintClass}`}>{locationKindLabel(location)}</p>
              <p className="break-words text-[15px]">{location.address}</p>
              {location.note && <p className="mt-1 whitespace-pre-line break-words text-[15px]">📝 {location.note}</p>}
              {(location.contactName || location.contactPhone) && (
                <p className={`mt-1 text-sm ${hintClass}`}>
                  {location.contactName}
                  {location.contactName && location.contactPhone && ", "}
                  {location.contactPhone && <Phone value={location.contactPhone} />}
                </p>
              )}
            </li>
          ))}
        </Items>
      </Section>

      <Section title="Услуги и тарифы">
        <Items empty="Услуг нет: заказать клиент не сможет.">
          {client.options.map((option) => (
            <Option key={option.id} option={option} />
          ))}
        </Items>
        <Link href={`/tg/admin/clients/${client.id}/services/new`} className={`mt-2 inline-block ${textButton}`}>
          ➕ Услуга
        </Link>
      </Section>
    </>
  );
}

/**
 * Подключён ли Telegram и «Пригласить» (ADR-0007 §4): ссылка приходит админу в личку служебного бота,
 * как у `/invite`, и пересылается клиенту оттуда. В браузер ссылка не попадает.
 */
function Telegram({ contact, clientActive }: { contact: ContactView; clientActive: boolean }) {
  const initData = useInitData();
  const [expiresAt, setExpiresAt] = useState(contact.inviteExpiresAt);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<ClientAdminErrorCode | null>(null);
  const [pending, startTransition] = useTransition();

  if (contact.telegramLinked) return <p className={`mt-1 text-sm ${hintClass}`}>Telegram подключён</p>;

  function invite() {
    startTransition(async () => {
      setError(null);
      setSent(false);
      const result = await inviteContact(initData, contact.id).catch(() => null);
      if (result?.status === "ok") {
        setExpiresAt(result.expiresAt);
        setSent(true);
      } else {
        setError(result?.code ?? "server_error");
      }
    });
  }

  return (
    <div className="mt-1">
      <p className={`text-sm ${hintClass}`}>
        Telegram не подключён{expiresAt && ` · приглашение до ${dateFormat.format(new Date(expiresAt))}`}
      </p>
      {clientActive && contact.status === "active" && (
        <button type="button" disabled={pending} onClick={invite} className={textButton}>
          {pending ? "Отправляем…" : expiresAt ? "✉️ Новая ссылка" : "✉️ Пригласить"}
        </button>
      )}
      {sent && (
        <p role="status" className={`text-sm ${hintClass}`}>
          Ссылка отправлена вам в чат с ботом: перешлите её клиенту.
        </p>
      )}
      {error && <AdminError code={error} />}
    </div>
  );
}

function Option({ option }: { option: OptionView }) {
  const { tariff } = option;
  return (
    <li className={`px-4 py-3 ${cardClass}`}>
      <Title name={option.name} mark={!option.active && "Отключена"} />
      {tariff.valid ? (
        <>
          <Prices lines={tariff.lines} />
          {tariff.byLocation.map(({ location, lines }) => (
            <div key={location} className="mt-3">
              <p className={`break-words text-sm ${hintClass}`}>{location}</p>
              <Prices lines={lines} />
            </div>
          ))}
        </>
      ) : (
        <p className="mt-1 text-[15px]">
          <StatusMark>Тариф заполнен с ошибкой: заказать клиент не сможет.</StatusMark>
        </p>
      )}
      {tariff.valid && tariff.buyout && (
        <p className="mt-2 text-[15px]">
          💰 Выкуп: комиссия {tariff.buyout.fee} Kč, лимит {tariff.buyout.limit} Kč
        </p>
      )}
      {option.points && (
        <p className={`mt-3 break-words text-sm ${hintClass}`}>
          Откуда: {option.points.pickup.join(", ") || "только адрес"} · Куда: {option.points.delivery.join(", ") || "только адрес"}
        </p>
      )}
      {option.pickup && <p className={`mt-3 break-words text-sm ${hintClass}`}>Забор по умолчанию: {option.pickup}</p>}
      {option.delivery && <p className={`mt-1 break-words text-sm ${hintClass}`}>Куда по умолчанию: {option.delivery}</p>}
    </li>
  );
}

function Prices({ lines }: { lines: TariffLine[] }) {
  return (
    <dl className="mt-1 text-[15px]">
      {lines.map((line) => (
        <div key={line.label} className="flex justify-between gap-3 py-0.5">
          <dt>
            {line.label}
            {line.base && <span className={hintClass}> · базовая</span>}
          </dt>
          <dd className="whitespace-nowrap tabular-nums">{line.price} Kč</dd>
        </div>
      ))}
    </dl>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-3 text-[15px]">
      <dt className={hintClass}>{label}</dt>
      <dd className="min-w-0 break-words text-right">{children || "—"}</dd>
    </div>
  );
}

function Title({ name, mark }: { name: string; mark: string | false }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h3 className="min-w-0 break-words font-medium">{name}</h3>
      {mark && <StatusMark>{mark}</StatusMark>}
    </div>
  );
}

function Items({ children, empty }: { children: ReactNode[]; empty: string }) {
  return children.length > 0 ? <ul className="space-y-2">{children}</ul> : <Hint>{empty}</Hint>;
}

function Phone({ value }: { value: string }) {
  return (
    <a href={`tel:${value}`} className={linkClass}>
      {value}
    </a>
  );
}
