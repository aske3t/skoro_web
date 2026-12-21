"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { addClientService, loadNewServiceForm, type AddServiceState } from "@/lib/clients/actions";
import { SERVICE_NAME_MAX, type ClientFieldErrors } from "@/lib/clients/constants";
import type { ServiceLocationView, SlotView } from "@/lib/clients/view";
import { AdminError, useAdminData, useInitData } from "./AdminShell";
import { FieldError, TextField } from "./fields";
import { emptyOption, type NewClientState } from "./new-client-state";
import { TariffFields } from "./TariffFields";
import { Hint, primaryButton, Section, textButton } from "./ui";

/**
 * «➕ Услуга» в карточке клиента (ADR-0008 §8): своё название и тариф на форме «Доставка по городу».
 * «Забор» — такая услуга с «Куда по умолчанию» = пункт приёма клиента; «Выкуп» — комиссия и лимит.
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
  const [name, setName] = useState("");
  const [option, setOption] = useState<NewClientState["option"]>(emptyOption);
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
      const result = await addClientService(initData, clientId, { id, name, option }).catch(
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
          value={name}
          maxLength={SERVICE_NAME_MAX}
          error={errors.name}
          onChange={(value) => {
            setName(value);
            clear("name");
          }}
        />
      </Section>

      <Section title="Тариф">
        <TariffFields
          option={option}
          slots={slots}
          locations={locations}
          errors={errors}
          deliveryDefault
          onChange={(change, touched) => {
            setOption((prev) => ({ ...prev, ...change }));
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
