"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { addClientService, loadNewServiceForm, type AddServiceState } from "@/lib/clients/actions";
import { SERVICE_NAME_MAX, type ClientFieldErrors } from "@/lib/clients/constants";
import type { ServiceLocationView, SlotView } from "@/lib/clients/view";
import { AdminError, useAdminData, useInitData } from "./AdminShell";
import { CheckGroup, FieldError, TextField } from "./fields";
import { initialServiceState, withPointRole, withRoles, type ServiceState } from "./service-state";
import { TariffFields } from "./TariffFields";
import { Hint, primaryButton, Section, textButton } from "./ui";

/**
 * «➕ Услуга» в карточке клиента (ADR-0008 §8): своё название и тариф на форме «Доставка по городу».
 * Роль каждой точки — в этой услуге (P-59): у «Забора» магазин — «Куда». «Выкуп» — комиссия и лимит.
 */
export function NewService({ clientId }: { clientId: string }) {
  const state = useAdminData(loadNewServiceForm, clientId);
  return (
    <>
      <Link href={`/tg/admin/clients/${clientId}`} className={`mb-3 inline-block ${textButton}`}>
        ← Карточка клиента
      </Link>
      {!state && <Hint>Загружаем…</Hint>}
      {state?.status === "error" && <AdminError code={state.code} />}
      {state?.status === "ok" && (
        <ServiceForm clientId={clientId} clientName={state.clientName} slots={state.slots} locations={state.locations} />
      )}
    </>
  );
}

function ServiceForm({
  clientId,
  clientName,
  slots,
  locations,
}: {
  clientId: string;
  clientName: string;
  slots: SlotView[];
  locations: ServiceLocationView[];
}) {
  const initData = useInitData();
  const router = useRouter();
  // `id` выдаёт форма: повторное нажатие не создаст вторую услугу.
  const [id] = useState(() => crypto.randomUUID());
  const [form, setForm] = useState<ServiceState>(initialServiceState);
  const [errors, setErrors] = useState<ClientFieldErrors>({});
  const [failure, setFailure] = useState<Exclude<AddServiceState, { status: "ok" }> | null>(null);
  const [pending, startTransition] = useTransition();

  function clear(path: string) {
    setFailure(null);
    setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== path && !key.startsWith(`${path}.`))));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    startTransition(async () => {
      const result = await addClientService(initData, clientId, { id, ...form }).catch(
        (): AddServiceState => ({ status: "error", code: "server_error" }),
      );
      if (result.status === "ok") {
        router.replace(`/tg/admin/clients/${clientId}`);
        return;
      }
      setErrors(result.fieldErrors ?? {});
      setFailure(result.code === "validation" ? null : result);
    });
  }

  return (
    <form onSubmit={submit} noValidate>
      <h1 className="break-words text-xl font-semibold">Новая услуга</h1>
      <p className="mt-0.5 text-sm">{clientName}</p>

      <Section title="Услуга">
        <TextField
          name="name"
          label="Название для клиента"
          hint="Так услугу увидят в «Новый заказ», например «Забор». Форма — как у доставки по городу."
          value={form.name}
          maxLength={SERVICE_NAME_MAX}
          error={errors.name}
          onChange={(name) => {
            setForm((prev) => ({ ...prev, name }));
            clear("name");
          }}
        />
      </Section>

      <Section title="Точки в этой услуге">
        {locations.length === 0 ? (
          <Hint>Точек нет: адреса «Откуда» и «Куда» клиент вводит в заказе сам.</Hint>
        ) : (
          <div className="space-y-4">
            <Hint>Не отмечена — в заказе этой услуги точки нет, только адрес. Роль действует только здесь.</Hint>
            {locations.map((location) => (
              <CheckGroup
                key={location.id}
                name={`points.${location.id}`}
                label={location.name}
                error={errors.points}
                errorText="Точка недоступна: обновите страницу."
                options={[
                  {
                    label: "Забираем отсюда — «Откуда»",
                    checked: form.points.pickup.includes(location.id),
                    onChange: (on) => {
                      setForm((prev) => withPointRole(prev, location.id, "pickup", on));
                      clear("points");
                    },
                  },
                  {
                    label: "Привозим сюда — «Куда»",
                    checked: form.points.delivery.includes(location.id),
                    onChange: (on) => {
                      setForm((prev) => withPointRole(prev, location.id, "delivery", on));
                      clear("points");
                    },
                  },
                ]}
              />
            ))}
          </div>
        )}
      </Section>

      <Section title="Тариф">
        <TariffFields
          option={form.option}
          slots={slots}
          locations={withRoles(locations, form.points)}
          errors={errors}
          deliveryDefault
          onChange={(change, touched) => {
            setForm((prev) => ({ ...prev, option: { ...prev.option, ...change } }));
            clear(touched);
          }}
        />
      </Section>

      {Object.keys(errors).length > 0 && (
        <div role="alert" className="mt-6">
          <FieldError>Проверьте отмеченные поля.</FieldError>
        </div>
      )}
      {failure && <AdminError code={failure.code} />}
      <button type="submit" disabled={pending} className={`mt-6 ${primaryButton}`}>
        {pending ? "Сохраняем…" : "Добавить услугу"}
      </button>
    </form>
  );
}
