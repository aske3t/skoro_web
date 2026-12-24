"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState, useTransition, type FormEvent, type ReactNode } from "react";
import {
  addClientService,
  loadNewServiceForm,
  loadServiceForm,
  updateClientService,
  type AddServiceState,
} from "@/lib/clients/actions";
import { SERVICE_NAME_MAX, type ClientFieldErrors } from "@/lib/clients/constants";
import type { ServiceLocationView, SlotView } from "@/lib/clients/view";
import { AdminError, useAdminData, useInitData } from "./AdminShell";
import { CheckGroup, FieldError, Segmented, TextField } from "./fields";
import { initialServiceState, withPointRole, withRoles, type ServiceState } from "./service-state";
import { TariffFields } from "./TariffFields";
import { ErrorNote, Hint, primaryButton, Section, StatusMark, textButton } from "./ui";

function BackLink({ clientId }: { clientId: string }) {
  return (
    <Link href={`/tg/admin/clients/${clientId}`} className={`mb-3 inline-block ${textButton}`}>
      ← Карточка клиента
    </Link>
  );
}

/**
 * «➕ Услуга» в карточке клиента (ADR-0008 §8): своё название и тариф на форме «Доставка по городу».
 * Роль каждой точки — в этой услуге (P-59): у «Забора» магазин — «Куда». «Выкуп» — комиссия и лимит.
 * Форма «Задача» (P-62) — только название: цену каждого заказа назначает менеджер.
 */
export function NewService({ clientId }: { clientId: string }) {
  const state = useAdminData(loadNewServiceForm, clientId);
  // `id` выдаёт форма: повторное нажатие не создаст вторую услугу.
  const [id] = useState(() => crypto.randomUUID());
  return (
    <>
      <BackLink clientId={clientId} />
      {!state && <Hint>Загружаем…</Hint>}
      {state?.status === "error" && <AdminError code={state.code} />}
      {state?.status === "ok" && (
        <ServiceForm
          heading="Новая услуга"
          clientId={clientId}
          clientName={state.clientName}
          slots={state.slots}
          locations={state.locations}
          initial={initialServiceState()}
          ownRoles
          chooseForm
          nameHint="Так услугу увидят в «Новый заказ», например «Забор» или «Задача»."
          submitLabel="Добавить услугу"
          save={(initData, form) => addClientService(initData, clientId, { id, ...form })}
        />
      )}
    </>
  );
}

/**
 * «✏️ Изменить» у услуги (шаг 4): название, роли точек, тариф и выкуп. Отключённые точки видны с
 * пометкой: их роли и цены сохраняются до включения. Чужая правка после загрузки — «откройте заново».
 */
export function EditService({ clientId, optionId }: { clientId: string; optionId: string }) {
  // Стабильная ссылка: `useAdminData` запрашивает заново при каждой новой функции.
  const load = useCallback((initData: string, id: string) => loadServiceForm(initData, clientId, id), [clientId]);
  const state = useAdminData(load, optionId);
  return (
    <>
      <BackLink clientId={clientId} />
      {!state && <Hint>Загружаем…</Hint>}
      {state?.status === "error" && <AdminError code={state.code} />}
      {state?.status === "ok" && (
        <ServiceForm
          heading="Услуга"
          mark={state.service.active ? undefined : "Отключена"}
          clientId={clientId}
          clientName={state.clientName}
          slots={state.slots}
          locations={state.locations.map((location) =>
            location.active ? location : { ...location, name: `${location.name} (отключена)` },
          )}
          initial={state.form}
          ownRoles={state.service.hasRoles}
          notice={
            !state.service.tariffValid && (
              <ErrorNote>Тариф был заполнен с ошибкой: проверьте цены. До исправления заказать эту услугу нельзя.</ErrorNote>
            )
          }
          nameHint="Так услугу увидят в «Новый заказ». Прошлые заказы тоже покажут новое название."
          submitLabel="Сохранить"
          save={(initData, form) =>
            updateClientService(initData, clientId, optionId, { ...form, updatedAt: state.service.updatedAt })
          }
        />
      )}
    </>
  );
}

function ServiceForm({
  heading,
  mark,
  clientId,
  clientName,
  slots,
  locations,
  initial,
  ownRoles,
  chooseForm = false,
  notice,
  nameHint,
  submitLabel,
  save,
}: {
  heading: string;
  mark?: string;
  clientId: string;
  clientName: string;
  slots: SlotView[];
  locations: ServiceLocationView[];
  initial: ServiceState;
  /** Свои роли точек в услуге (P-59). Без них «Откуда» и «Куда» — по «Что здесь» у самих точек. */
  ownRoles: boolean;
  /** Новая услуга: вид формы выбирается один раз, у заведённой он не меняется. */
  chooseForm?: boolean;
  notice?: ReactNode;
  nameHint: string;
  submitLabel: string;
  save: (initData: string, form: ServiceState) => Promise<AddServiceState>;
}) {
  const initData = useInitData();
  const router = useRouter();
  const [form, setForm] = useState<ServiceState>(initial);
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
      const result = await save(initData, form).catch((): AddServiceState => ({ status: "error", code: "server_error" }));
      if (result.status === "ok") {
        router.replace(`/tg/admin/clients/${clientId}`);
        return;
      }
      setErrors(result.fieldErrors ?? {});
      setFailure(result.code === "validation" ? null : result);
    });
  }

  const tariffLocations = ownRoles ? withRoles(locations, form.points) : locations;
  const task = form.formKind === "task";

  return (
    <form onSubmit={submit} noValidate>
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="min-w-0 break-words text-xl font-semibold">{heading}</h1>
        {mark && <StatusMark>{mark}</StatusMark>}
      </div>
      <p className="mt-0.5 text-sm">{clientName}</p>
      {notice && <div className="mt-3">{notice}</div>}

      <Section title="Услуга">
        {chooseForm && (
          <div className="mb-4">
            <Segmented
              name="formKind"
              label="Форма заказа"
              value={form.formKind}
              options={[
                { value: "city_delivery", label: "Доставка по городу" },
                { value: "task", label: "Задача" },
              ]}
              onChange={(formKind) => {
                setForm((prev) => ({ ...prev, formKind }));
                clear("formKind");
              }}
            />
            {errors.formKind && <FieldError>Выберите форму заказа.</FieldError>}
          </div>
        )}
        <TextField
          name="name"
          label="Название для клиента"
          hint={nameHint}
          value={form.name}
          maxLength={SERVICE_NAME_MAX}
          error={errors.name}
          onChange={(name) => {
            setForm((prev) => ({ ...prev, name }));
            clear("name");
          }}
        />
      </Section>

      {task ? (
        <Section title="Цена">
          <Hint>
            Цену каждого заказа назначает менеджер: клиент описывает задачу, маршрут и машину, менеджер ставит цену, клиент её
            подтверждает. Точки клиента в маршруте — любые включённые.
          </Hint>
        </Section>
      ) : (
        <>
          <Section title="Точки в этой услуге">
            {!ownRoles ? (
              <Hint>«Откуда» и «Куда» в этой услуге — по флажкам «Что здесь» у самих точек: «✏️ Изменить» у точки в карточке.</Hint>
            ) : locations.length === 0 ? (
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
              locations={tariffLocations}
              errors={errors}
              // Без своих ролей подсказка «отметьте выше» не к месту: «Куда» — только если пункты приёма уже есть.
              deliveryDefault={ownRoles || tariffLocations.some((location) => location.isDropoff)}
              onChange={(change, touched) => {
                setForm((prev) => ({ ...prev, option: { ...prev.option, ...change } }));
                clear(touched);
              }}
            />
          </Section>
        </>
      )}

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
