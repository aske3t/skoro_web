"use client";

import type { ReactNode } from "react";
import { CONTACT_NAME_MAX, LOCATION_NAME_MAX, LOCATION_NOTE_MAX, type ClientFieldErrors } from "@/lib/clients/constants";
import { ADDRESS_MAX } from "@/lib/leads/constants";
import { formatPhoneInput } from "@/lib/leads/phone-format";
import { CheckGroup, TextField } from "./fields";
import type { LocationForm } from "./new-client-state";

export type LocationKindChange = { isPickup: boolean } | { isDropoff: boolean };

/**
 * Поля одной точки: в форме нового клиента и на странице точки. `prefix` — путь полей в ошибках
 * сервера: `locations.0.` в форме клиента, пусто на странице точки. Смена типа идёт отдельно
 * (`onKindChange`): в форме клиента она чистит тариф.
 */
export function LocationFields({
  location,
  errors,
  prefix = "",
  nameLabel = "Название",
  kindHint,
  onChange,
  onKindChange,
}: {
  location: LocationForm;
  errors: ClientFieldErrors;
  prefix?: string;
  nameLabel?: string;
  kindHint?: ReactNode;
  onChange: (change: Partial<Omit<LocationForm, "id" | "isPickup" | "isDropoff">>) => void;
  onKindChange: (kind: LocationKindChange) => void;
}) {
  const path = (field: string) => `${prefix}${field}`;
  return (
    <>
      <TextField
        name={path("name")}
        label={nameLabel}
        placeholder="Склад, магазин, офис"
        value={location.name}
        maxLength={LOCATION_NAME_MAX}
        error={errors[path("name")]}
        onChange={(name) => onChange({ name })}
      />
      <div>
        <CheckGroup
          name={path("kind")}
          label="Что здесь"
          error={errors[path("kind")]}
          errorText="Отметьте хотя бы одно."
          options={[
            {
              label: "Забираем отсюда — «Откуда»",
              checked: location.isPickup,
              onChange: (isPickup) => onKindChange({ isPickup }),
            },
            {
              label: "Привозим сюда — «Куда», пункт приёма",
              checked: location.isDropoff,
              onChange: (isDropoff) => onKindChange({ isDropoff }),
            },
          ]}
        />
        {kindHint}
      </div>
      <TextField
        name={path("address")}
        label="Адрес"
        placeholder="Masarykova 1, Brno"
        hint="Улица, номер дома, город. По этому адресу поедет курьер."
        value={location.address}
        maxLength={ADDRESS_MAX}
        error={errors[path("address")]}
        onChange={(address) => onChange({ address })}
      />
      <TextField
        name={path("contactName")}
        label="Кто на месте"
        optional
        value={location.contactName}
        maxLength={CONTACT_NAME_MAX}
        error={errors[path("contactName")]}
        onChange={(contactName) => onChange({ contactName })}
      />
      <TextField
        name={path("contactPhone")}
        label="Телефон на месте"
        kind="phone"
        optional
        value={location.contactPhone}
        error={errors[path("contactPhone")]}
        onChange={(contactPhone) => onChange({ contactPhone })}
        onBlur={() => location.contactPhone && onChange({ contactPhone: formatPhoneInput(location.contactPhone) })}
      />
      <TextField
        name={path("note")}
        label="Заметка"
        optional
        multiline
        hint="Видят только админы."
        value={location.note}
        maxLength={LOCATION_NOTE_MAX}
        error={errors[path("note")]}
        onChange={(note) => onChange({ note })}
      />
    </>
  );
}
