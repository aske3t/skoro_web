"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState, useTransition, type FormEvent } from "react";
import {
  addLocation,
  loadLocationForm,
  loadNewLocationForm,
  updateLocation,
  type LocationSaveState,
} from "@/lib/clients/actions";
import type { ClientFieldErrors } from "@/lib/clients/constants";
import type { LocationEditView, LocationView } from "@/lib/clients/view";
import { AdminError, useAdminData, useInitData } from "./AdminShell";
import { FieldError } from "./fields";
import { LocationFields, type LocationKindChange } from "./LocationFields";
import { newLocation, type LocationForm } from "./new-client-state";
import { Hint, hintClass, primaryButton, Section, StatusMark, textButton } from "./ui";

type SaveError = Exclude<LocationSaveState, { status: "ok" }>;

const KIND_HINT =
  "«Что здесь» действует в услугах без своих ролей точек, например в «Доставке по городу», заведённой вместе с клиентом. В услуге из «➕ Услуга» роль точки задаётся в самой услуге.";

function BackLink({ clientId }: { clientId: string }) {
  return (
    <Link href={`/tg/admin/clients/${clientId}`} className={`mb-3 inline-block ${textButton}`}>
      ← Карточка клиента
    </Link>
  );
}

/** «➕ Точка» в карточке клиента (шаг 4). */
export function NewLocation({ clientId }: { clientId: string }) {
  const state = useAdminData(loadNewLocationForm, clientId);
  return (
    <>
      <BackLink clientId={clientId} />
      {!state && <Hint>Загружаем…</Hint>}
      {state?.status === "error" && <AdminError code={state.code} />}
      {state?.status === "ok" && (
        <Editor
          title="Новая точка"
          clientId={clientId}
          clientName={state.clientName}
          // `id` выдаёт форма: повторное нажатие не создаст вторую точку.
          initial={newLocation()}
          submitLabel="Добавить точку"
          save={(initData, form) => addLocation(initData, clientId, form)}
        />
      )}
    </>
  );
}

/** «Изменить» у точки: поля и тип (P-56). Чужая правка после загрузки — «откройте заново». */
export function EditLocation({ clientId, locationId }: { clientId: string; locationId: string }) {
  // Стабильная ссылка: `useAdminData` запрашивает заново при каждой новой функции.
  const load = useCallback(
    (initData: string, id: string) => loadLocationForm(initData, clientId, id),
    [clientId],
  );
  const state = useAdminData(load, locationId);
  return (
    <>
      <BackLink clientId={clientId} />
      {!state && <Hint>Загружаем…</Hint>}
      {state?.status === "error" && <AdminError code={state.code} />}
      {state?.status === "ok" && (
        <Editor
          title="Точка"
          clientId={clientId}
          clientName={state.clientName}
          initial={toForm(state.location)}
          loaded={state}
          submitLabel="Сохранить"
          save={(initData, form) =>
            updateLocation(initData, clientId, locationId, { ...form, updatedAt: state.location.updatedAt })
          }
        />
      )}
    </>
  );
}

const toForm = (location: LocationView): LocationForm => ({
  id: location.id,
  name: location.name,
  address: location.address,
  contactName: location.contactName ?? "",
  contactPhone: location.contactPhone ?? "",
  note: location.note ?? "",
  isPickup: location.isPickup,
  isDropoff: location.isDropoff,
});

function Editor({
  title,
  clientId,
  clientName,
  initial,
  loaded,
  submitLabel,
  save,
}: {
  title: string;
  clientId: string;
  clientName: string;
  initial: LocationForm;
  /** Только у правки: была ли точка забора и приёма и что уберёт снятый флажок. */
  loaded?: LocationEditView;
  submitLabel: string;
  save: (initData: string, form: LocationForm) => Promise<LocationSaveState>;
}) {
  const initData = useInitData();
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<ClientFieldErrors>({});
  const [failure, setFailure] = useState<SaveError | null>(null);
  const [pending, startTransition] = useTransition();

  function change(next: Partial<LocationForm>, ...touched: string[]) {
    setForm((prev) => ({ ...prev, ...next }));
    setFailure(null);
    setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !touched.includes(key))));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    startTransition(async () => {
      const result = await save(initData, form).catch((): LocationSaveState => ({ status: "error", code: "server_error" }));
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
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="min-w-0 break-words text-xl font-semibold">{title}</h1>
        {loaded && !loaded.location.active && <StatusMark>Отключена</StatusMark>}
      </div>
      <p className="mt-0.5 text-sm">{clientName}</p>

      <Section title="Данные точки">
        <div className="space-y-4">
          <Hint>{KIND_HINT}</Hint>
          <LocationFields
            location={form}
            errors={errors}
            kindHint={loaded && <RemovalNote loaded={loaded} form={form} />}
            onChange={(next) => change(next, ...Object.keys(next))}
            onKindChange={(kind: LocationKindChange) => change(kind, "kind")}
          />
        </div>
      </Section>

      {Object.keys(errors).length > 0 && (
        <div role="alert" className="mt-6">
          <FieldError>Проверьте отмеченные поля.</FieldError>
        </div>
      )}
      {failure && <AdminError code={failure.code} />}
      <button type="submit" disabled={pending} className={`mt-6 ${primaryButton}`}>
        {pending ? "Сохраняем…" : submitLabel}
      </button>
    </form>
  );
}

const quoted = (names: string[]) => names.map((name) => `«${name}»`).join(", ");

/** Что уберёт снятый флажок: сохранение сделает это в той же записи, что и точку. */
function RemovalNote({ loaded, form }: { loaded: LocationEditView; form: LocationForm }) {
  const { location, refs } = loaded;
  const pickupLost = location.isPickup && !form.isPickup;
  const deliveryLost = location.isDropoff && !form.isDropoff;
  const lines = [
    ...(pickupLost
      ? refs.pickup.map(({ name, price, byDefault }) => {
          const what = [price && "своя цена этой точки", byDefault && "«Откуда по умолчанию»"].filter(Boolean).join(" и ");
          return `«${name}»: уберётся ${what}.`;
        })
      : []),
    ...(deliveryLost && refs.delivery.length > 0 ? [`${quoted(refs.delivery)}: уберётся «Куда по умолчанию».`] : []),
  ];
  if (lines.length === 0) return null;
  return (
    <div role="status" className={`mt-2 space-y-1 text-sm ${hintClass}`}>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}
