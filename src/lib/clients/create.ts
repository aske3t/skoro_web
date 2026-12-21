import type { z } from "zod";
import { DEFAULT_OPTION_SLUG, type ClientAdminErrorCode, type ClientFieldErrors } from "./constants.ts";
import { fieldErrorsOf, prefixErrors } from "./field-errors.ts";
import { parseOption, type OptionData } from "./option.ts";
import { newClientSchema } from "./schema.ts";

export type NewClient = z.output<typeof newClientSchema> & { option: OptionData };

export type ParsedNewClient = { ok: true; data: NewClient } | { ok: false; fieldErrors: ClientFieldErrors };

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

/**
 * Форма нового клиента целиком. Ошибки данных и тарифа возвращаются вместе, чтобы админ
 * исправил всё за один раз. `slotSlugs` — слоты из БД.
 */
export function parseNewClient(raw: unknown, slotSlugs: readonly string[]): ParsedNewClient {
  const input = asRecord(raw);
  // Своя цена и «Откуда по умолчанию» — только у точек забора: пункт приёма в «Откуда» не выбрать (P-56).
  // «Куда по умолчанию» — только пункт приёма.
  const locations = (Array.isArray(input.locations) ? input.locations : []).map(asRecord);
  const idsWhere = (fits: (location: Record<string, unknown>) => boolean) =>
    locations
      .filter(fits)
      .map((location) => location.id)
      .filter((id): id is string => typeof id === "string");
  const locationIds = idsWhere((location) => location.isPickup !== false);
  const dropoffIds = idsWhere((location) => location.isDropoff === true);

  const main = newClientSchema.safeParse(raw);
  const option = parseOption(input.option, { slotSlugs, locationIds }, dropoffIds);
  if (main.success && option.ok) return { ok: true, data: { ...main.data, option: option.option } };
  return {
    ok: false,
    fieldErrors: {
      ...(main.success ? {} : fieldErrorsOf(main.error)),
      ...(option.ok ? {} : prefixErrors("option", option.fieldErrors)),
    },
  };
}

/** Аргумент `public.admin_create_client`: ключи — как колонки таблиц (см. миграцию location_kinds). */
export function buildCreatePayload(
  { id, leadId, client, contacts, locations, option }: NewClient,
  admin: { telegramId: number; name: string },
) {
  return {
    client: {
      id,
      type: client.type,
      name: client.name,
      ico: client.ico,
      email: client.email,
      phone: client.phone,
      default_payment_method: client.defaultPaymentMethod,
    },
    contacts: contacts.map(({ name, phone, email }) => ({ name, phone, email })),
    locations: locations.map((location) => ({
      id: location.id,
      name: location.name,
      address: location.address,
      contact_name: location.contactName,
      contact_phone: location.contactPhone,
      note: location.note,
      is_pickup: location.isPickup,
      is_dropoff: location.isDropoff,
    })),
    option: {
      slug: DEFAULT_OPTION_SLUG,
      tariff_kind: option.tariffKind,
      tariff_params: option.tariffParams,
      form_defaults: option.formDefaults,
    },
    lead_id: leadId,
    created_by_tg_id: admin.telegramId,
    created_by_name: admin.name,
  };
}

const CREATE_ERRORS: Record<string, ClientAdminErrorCode> = {
  lead_not_found: "not_found",
  lead_not_question: "lead_not_question",
  lead_already_linked: "lead_already_linked",
};

/**
 * Код по ошибке `admin_create_client`. Незнакомая — `server_error`: данные уже проверены формой.
 * Не писать в лог `details` такой ошибки: Postgres кладёт туда значения строки, то есть данные клиента.
 */
export function createErrorCode(error: { message: string }): ClientAdminErrorCode {
  return Object.hasOwn(CREATE_ERRORS, error.message) ? CREATE_ERRORS[error.message] : "server_error";
}
