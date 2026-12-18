"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { checkNewClient, createClient, findCompany, type NewClientError } from "@/lib/clients/actions";
import {
  CLIENT_NAME_MAX,
  CONTACT_NAME_MAX,
  LOCATION_NAME_MAX,
  LOCATION_NOTE_MAX,
  type ClientFieldErrors,
} from "@/lib/clients/constants";
import type { NewClient } from "@/lib/clients/create";
import type { LeadDraft, SlotView } from "@/lib/clients/view";
import { ADDRESS_MAX, EMAIL_MAX } from "@/lib/leads/constants";
import { formatPhoneInput } from "@/lib/leads/phone-format";
import { currentWebApp } from "../telegram-web-app";
import { AdminError, useInitData } from "./AdminShell";
import { CheckGroup, FieldError, Segmented, TextField } from "./fields";
import {
  initialState,
  newContact,
  newLocation,
  withLocationKind,
  withoutLocation,
  type NewClientState,
} from "./new-client-state";
import { NewClientSummary } from "./NewClientSummary";
import { TariffFields } from "./TariffFields";
import { cardClass, Hint, hintClass, primaryButton, secondaryButton, Section, textButton } from "./ui";

const ARES_TEXT = {
  found: "Название взято из ARES.",
  inactive: "По данным ARES фирма закрыта.",
  not_found: "Фирмы с таким IČO в ARES нет.",
  invalid: "Проверьте IČO: 8 цифр, контрольная должна сойтись.",
  unavailable: "ARES не отвечает: введите название сами.",
} as const;

const requestFailed = (): NewClientError => ({ status: "error", code: "server_error" });

const replaceAt = <T,>(list: T[], index: number, change: Partial<T>) =>
  list.map((item, i) => (i === index ? { ...item, ...change } : item));

export function NewClientForm({ slots, lead }: { slots: SlotView[]; lead: LeadDraft | null }) {
  const initData = useInitData();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState(() => initialState(lead));
  const [summary, setSummary] = useState<NewClient | null>(null);
  const [errors, setErrors] = useState<ClientFieldErrors>({});
  const [failure, setFailure] = useState<NewClientError | null>(null);
  const [company, setCompany] = useState<keyof typeof ARES_TEXT | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pending, startTransition] = useTransition();
  const [searching, startSearch] = useTransition();

  // Случайное закрытие Mini App теряет всю форму: Telegram переспросит.
  useEffect(() => {
    if (!dirty) return;
    const webApp = currentWebApp();
    webApp?.enableClosingConfirmation?.();
    return () => webApp?.disableClosingConfirmation?.();
  }, [dirty]);

  /** `touched` — пути полей, ошибки которых больше не актуальны, вместе с вложенными. */
  function update(change: (form: NewClientState) => NewClientState, ...touched: string[]) {
    setDirty(true);
    setFailure(null);
    setForm(change);
    const stale = (path: string) => touched.some((t) => path === t || path.startsWith(`${t}.`));
    setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([path]) => !stale(path))));
  }

  const setClient = (change: Partial<NewClientState["client"]>) =>
    update((f) => ({ ...f, client: { ...f.client, ...change } }), ...Object.keys(change).map((key) => `client.${key}`));
  const setContact = (index: number, change: Partial<NewClientState["contacts"][number]>) =>
    update(
      (f) => ({ ...f, contacts: replaceAt(f.contacts, index, change) }),
      ...Object.keys(change).map((key) => `contacts.${index}.${key}`),
    );
  const setLocation = (index: number, change: Partial<NewClientState["locations"][number]>) =>
    update(
      (f) => ({ ...f, locations: replaceAt(f.locations, index, change) }),
      ...Object.keys(change).map((key) => `locations.${index}.${key}`),
    );

  function fillByIco() {
    const { ico } = form.client;
    startSearch(async () => {
      const state = await findCompany(initData, ico).catch(requestFailed);
      if (state.status === "error") {
        setFailure(state);
        return;
      }
      setCompany(state.result.status);
      if (state.result.status === "found") setClient({ name: state.result.name });
    });
  }

  function showError(error: NewClientError) {
    const fieldErrors = error.fieldErrors ?? {};
    if (error.code !== "validation" || Object.keys(fieldErrors).length === 0) {
      setFailure(error);
      return;
    }
    setErrors(fieldErrors);
    setSummary(null);
    // Форму могла закрывать сводка: фокус — после того, как React её покажет.
    setTimeout(() => {
      const inputs = [...(formRef.current?.querySelectorAll<HTMLElement>("[name]") ?? [])];
      const first = inputs.find((input) => fieldErrors[input.getAttribute("name") ?? ""]);
      first?.closest("details")?.setAttribute("open", "");
      first?.scrollIntoView({ behavior: "smooth", block: "center" });
      first?.focus({ preventScroll: true });
    }, 0);
  }

  function check(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    startTransition(async () => {
      const state = await checkNewClient(initData, form).catch(requestFailed);
      if (state.status === "error") {
        showError(state);
        return;
      }
      setErrors({});
      setFailure(null);
      setSummary(state.client);
      window.scrollTo({ top: 0 });
    });
  }

  function create() {
    if (pending) return;
    startTransition(async () => {
      const state = await createClient(initData, form).catch(requestFailed);
      if (state.status === "error") showError(state);
      else router.replace(`/tg/admin/clients/${state.clientId}`);
    });
  }

  const failureNote = failure && (
    <div className="mt-4">
      <AdminError code={failure.code} />
      {failure.clientId && (
        <Link href={`/tg/admin/clients/${failure.clientId}`} className={textButton}>
          Открыть этого клиента
        </Link>
      )}
    </div>
  );

  if (summary) {
    return (
      <>
        <NewClientSummary client={summary} slots={slots} />
        {failureNote}
        <div className="mt-6 space-y-2">
          <button type="button" onClick={create} disabled={pending} className={primaryButton}>
            {pending ? "Создаём…" : "Создать клиента"}
          </button>
          <button type="button" onClick={() => setSummary(null)} disabled={pending} className={secondaryButton}>
            Исправить
          </button>
        </div>
      </>
    );
  }

  const { client, contacts, locations, option } = form;

  return (
    <form ref={formRef} onSubmit={check} noValidate>
      <h1 className="text-xl font-semibold">Новый клиент</h1>
      {lead && (
        <div className={`mt-3 px-4 py-3 ${cardClass}`}>
          <p className={`text-sm ${hintClass}`}>
            Из заявки{lead.number !== null && ` №${lead.number}`}. Текст ниже — подсказка, у клиента он не сохранится.
          </p>
          {lead.message && <p className="mt-1 whitespace-pre-line break-words text-[15px]">{lead.message}</p>}
        </div>
      )}

      <Section title="Клиент">
        <div className="space-y-4">
          <Segmented
            name="client.type"
            label="Кто это"
            value={client.type}
            options={[
              { value: "company", label: "Компания" },
              { value: "person", label: "Частное лицо" },
            ]}
            onChange={(type) => {
              setClient({ type });
              setCompany(null);
            }}
          />
          {client.type === "company" && (
            <TextField
              name="client.ico"
              label="IČO"
              kind="ico"
              value={client.ico}
              maxLength={12}
              error={errors["client.ico"]}
              onChange={(ico) => {
                setClient({ ico });
                setCompany(null);
              }}
              hint={
                <>
                  <button
                    type="button"
                    onClick={fillByIco}
                    disabled={searching || !client.ico.trim()}
                    className={textButton}
                  >
                    {searching ? "Ищем в ARES…" : "Заполнить название по IČO"}
                  </button>
                  <span role="status" className="block">
                    {company && ARES_TEXT[company]}
                  </span>
                </>
              }
            />
          )}
          <TextField
            name="client.name"
            label={client.type === "company" ? "Название" : "Имя и фамилия"}
            value={client.name}
            maxLength={CLIENT_NAME_MAX}
            error={errors["client.name"]}
            onChange={(name) => setClient({ name })}
          />
          <TextField
            name="client.phone"
            label="Общий телефон"
            kind="phone"
            optional
            value={client.phone}
            error={errors["client.phone"]}
            onChange={(phone) => setClient({ phone })}
            onBlur={() => client.phone && setClient({ phone: formatPhoneInput(client.phone) })}
          />
          <TextField
            name="client.email"
            label="Общий email"
            kind="email"
            optional
            value={client.email}
            maxLength={EMAIL_MAX}
            error={errors["client.email"]}
            onChange={(email) => setClient({ email })}
          />
          <Segmented
            name="client.defaultPaymentMethod"
            label="Расчёт"
            value={client.defaultPaymentMethod}
            options={[
              { value: "invoice", label: "По счёту" },
              { value: "cash", label: "Наличными" },
            ]}
            onChange={(defaultPaymentMethod) => setClient({ defaultPaymentMethod })}
          />
        </div>
      </Section>

      <Section title="Контакты">
        <Hint>Кто заказывает и получает сообщения о заказах. Нужен хотя бы один.</Hint>
        <div className="mt-3 space-y-6">
          {contacts.map((contact, i) => (
            <div key={contact.key} className="space-y-4">
              <TextField
                name={`contacts.${i}.name`}
                label={contacts.length > 1 ? `Контакт ${i + 1}: имя` : "Имя"}
                value={contact.name}
                maxLength={CONTACT_NAME_MAX}
                error={errors[`contacts.${i}.name`]}
                onChange={(name) => setContact(i, { name })}
              />
              <TextField
                name={`contacts.${i}.phone`}
                label="Телефон"
                kind="phone"
                value={contact.phone}
                error={errors[`contacts.${i}.phone`]}
                onChange={(phone) => setContact(i, { phone })}
                onBlur={() => contact.phone && setContact(i, { phone: formatPhoneInput(contact.phone) })}
              />
              <TextField
                name={`contacts.${i}.email`}
                label="Email"
                kind="email"
                optional
                hint="Без email письма о статусах не придут."
                value={contact.email}
                maxLength={EMAIL_MAX}
                error={errors[`contacts.${i}.email`]}
                onChange={(email) => setContact(i, { email })}
              />
              {contacts.length > 1 && (
                <button
                  type="button"
                  className={textButton}
                  onClick={() =>
                    update((f) => ({ ...f, contacts: f.contacts.filter((c) => c.key !== contact.key) }), "contacts")
                  }
                >
                  Убрать контакт {i + 1}
                </button>
              )}
            </div>
          ))}
        </div>
        <button
          type="button"
          className={`mt-4 ${secondaryButton}`}
          onClick={() => update((f) => ({ ...f, contacts: [...f.contacts, newContact()] }))}
        >
          Добавить контакт
        </button>
      </Section>

      <Section title="Точки">
        <Hint>
          Откуда забираем и куда привозим (своз, например в депо). Можно не добавлять: тогда адреса клиент вводит в
          заказе сам.
        </Hint>
        <div className="mt-3 space-y-6">
          {locations.map((location, i) => (
            <div key={location.id} className="space-y-4">
              <TextField
                name={`locations.${i}.name`}
                label={`Точка ${i + 1}: название`}
                placeholder="Склад, магазин, офис"
                value={location.name}
                maxLength={LOCATION_NAME_MAX}
                error={errors[`locations.${i}.name`]}
                onChange={(name) => setLocation(i, { name })}
              />
              <CheckGroup
                name={`locations.${i}.kind`}
                label="Что здесь"
                error={errors[`locations.${i}.kind`]}
                errorText="Отметьте хотя бы одно."
                options={[
                  {
                    label: "Забираем отсюда — «Откуда»",
                    checked: location.isPickup,
                    onChange: (isPickup) =>
                      update((f) => withLocationKind(f, location.id, { isPickup }), `locations.${i}.kind`, "option"),
                  },
                  {
                    label: "Привозим сюда — «Куда», пункт приёма",
                    checked: location.isDropoff,
                    onChange: (isDropoff) =>
                      update((f) => withLocationKind(f, location.id, { isDropoff }), `locations.${i}.kind`),
                  },
                ]}
              />
              <TextField
                name={`locations.${i}.address`}
                label="Адрес"
                placeholder="Masarykova 1, Brno"
                hint="Улица, номер дома, город. По этому адресу поедет курьер."
                value={location.address}
                maxLength={ADDRESS_MAX}
                error={errors[`locations.${i}.address`]}
                onChange={(address) => setLocation(i, { address })}
              />
              <TextField
                name={`locations.${i}.contactName`}
                label="Кто на месте"
                optional
                value={location.contactName}
                maxLength={CONTACT_NAME_MAX}
                error={errors[`locations.${i}.contactName`]}
                onChange={(contactName) => setLocation(i, { contactName })}
              />
              <TextField
                name={`locations.${i}.contactPhone`}
                label="Телефон на месте"
                kind="phone"
                optional
                value={location.contactPhone}
                error={errors[`locations.${i}.contactPhone`]}
                onChange={(contactPhone) => setLocation(i, { contactPhone })}
                onBlur={() =>
                  location.contactPhone && setLocation(i, { contactPhone: formatPhoneInput(location.contactPhone) })
                }
              />
              <TextField
                name={`locations.${i}.note`}
                label="Заметка"
                optional
                multiline
                hint="Видят только админы."
                value={location.note}
                maxLength={LOCATION_NOTE_MAX}
                error={errors[`locations.${i}.note`]}
                onChange={(note) => setLocation(i, { note })}
              />
              <button
                type="button"
                className={textButton}
                onClick={() => update((f) => withoutLocation(f, location.id), "locations", "option")}
              >
                Убрать точку {i + 1}
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className={`mt-4 ${secondaryButton}`}
          onClick={() => update((f) => ({ ...f, locations: [...f.locations, newLocation()] }))}
        >
          Добавить точку
        </button>
      </Section>

      <Section title="Доставка по городу: тариф">
        <TariffFields
          option={option}
          slots={slots}
          locations={locations}
          errors={errors}
          onChange={(change, touched) => update((f) => ({ ...f, option: { ...f.option, ...change } }), touched)}
        />
      </Section>

      {Object.keys(errors).length > 0 && (
        <div role="alert" className="mt-6">
          <FieldError>Проверьте отмеченные поля.</FieldError>
        </div>
      )}
      {failureNote}
      <button type="submit" disabled={pending} className={`mt-6 ${primaryButton}`}>
        {pending ? "Проверяем…" : "Далее"}
      </button>
    </form>
  );
}
