import { z } from "zod";
import { DEFAULT_OPTION_FORM_KIND, SERVICE_NAME_MAX, type ClientAdminErrorCode, type ClientFieldErrors } from "./constants.ts";
import { fieldErrorsOf, prefixErrors } from "./field-errors.ts";
import { parseOption, type OptionData } from "./option.ts";

// «➕ Услуга» в карточке клиента (ADR-0008 §8): уникальная опция клиента со своим названием
// и тарифом. Пока на форме «Доставка по городу»: «Забор» — та же форма с «Куда» по умолчанию.

const serviceSchema = z.object({
  /** Выдаёт форма: по нему функция БД узнаёт повторную отправку. */
  id: z.uuid({ error: "invalid" }),
  name: z.string({ error: "required" }).trim().min(1, "required").max(SERVICE_NAME_MAX, "too_long"),
});

export type NewService = z.output<typeof serviceSchema> & { option: OptionData };

export type ParsedNewService = { ok: true; data: NewService } | { ok: false; fieldErrors: ClientFieldErrors };

type ServiceLocation = { id: string; isPickup: boolean; isDropoff: boolean };

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

/** `slotSlugs` — слоты из БД, `locations` — включённые точки клиента из БД. */
export function parseNewService(
  raw: unknown,
  slotSlugs: readonly string[],
  locations: readonly ServiceLocation[],
): ParsedNewService {
  const main = serviceSchema.safeParse(raw);
  const option = parseOption(
    asRecord(raw).option,
    { slotSlugs, locationIds: locations.filter((l) => l.isPickup).map((l) => l.id) },
    locations.filter((l) => l.isDropoff).map((l) => l.id),
  );
  if (main.success && option.ok) return { ok: true, data: { ...main.data, option: option.option } };
  return {
    ok: false,
    fieldErrors: {
      ...(main.success ? {} : fieldErrorsOf(main.error)),
      ...(option.ok ? {} : prefixErrors("option", option.fieldErrors)),
    },
  };
}

/** Аргумент `public.admin_add_client_service` (миграция client_services). */
export function buildServicePayload(clientId: string, { id, name, option }: NewService, admin: { telegramId: number }) {
  return {
    client_id: clientId,
    service: { id, name, form_kind: DEFAULT_OPTION_FORM_KIND },
    option: {
      tariff_kind: option.tariffKind,
      tariff_params: option.tariffParams,
      form_defaults: option.formDefaults,
    },
    created_by_tg_id: admin.telegramId,
  };
}

/** Код по ошибке функции. Незнакомая — `server_error`; её `details` в лог не писать: там данные строки. */
export function serviceErrorCode(error: { message: string }): ClientAdminErrorCode {
  return error.message === "client_not_found" ? "not_found" : "server_error";
}
