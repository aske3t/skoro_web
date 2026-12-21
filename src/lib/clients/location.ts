import { z } from "zod";
import type { ClientAdminErrorCode, ClientFieldErrors } from "./constants.ts";
import { fieldErrorsOf } from "./field-errors.ts";
import { locationSchema, newLocationSchema, type LocationData, type NewLocationData } from "./schema.ts";

// Точки клиента в карточке (шаг 4, ADR-0007 §3, P-56): «➕ Точка», правка и тип точки.
// Без server-only: только разбор и сборка данных, запросы — в actions.ts.

type Admin = { telegramId: number };

export type ParsedNewLocation = { ok: true; data: NewLocationData } | { ok: false; fieldErrors: ClientFieldErrors };

export function parseNewLocation(raw: unknown): ParsedNewLocation {
  const parsed = newLocationSchema.safeParse(raw);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, fieldErrors: fieldErrorsOf(parsed.error) };
}

/** Когда форма загрузила строку: по нему узнаётся чужая правка. Время из ответа PostgREST. */
const loadTime = z.iso.datetime({ offset: true });
const updatedAtSchema = z.object({ updatedAt: loadTime });

export const isLoadTime = (value: unknown): value is string => loadTime.safeParse(value).success;

export type ParsedLocationEdit =
  | { ok: true; data: LocationData; updatedAt: string }
  | { ok: false; code: "validation"; fieldErrors: ClientFieldErrors }
  | { ok: false; code: "conflict" };

/**
 * Правка точки. Без времени загрузки строку не сверить с базой — как при чужой правке: откройте
 * заново. Такое приходит только из подделанной или устаревшей страницы.
 */
export function parseLocationEdit(raw: unknown): ParsedLocationEdit {
  const loaded = updatedAtSchema.safeParse(raw);
  if (!loaded.success) return { ok: false, code: "conflict" };
  const parsed = locationSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, code: "validation", fieldErrors: fieldErrorsOf(parsed.error) };
  return { ok: true, data: parsed.data, updatedAt: loaded.data.updatedAt };
}

const columnsOf = (location: LocationData) => ({
  name: location.name,
  address: location.address,
  contact_name: location.contactName,
  contact_phone: location.contactPhone,
  note: location.note,
  is_pickup: location.isPickup,
  is_dropoff: location.isDropoff,
});

/** Строка `client_locations` для «➕ Точка». */
export function buildNewLocationRow(clientId: string, { id, ...location }: NewLocationData, admin: Admin) {
  return { id, client_id: clientId, ...columnsOf(location), updated_by_tg_id: admin.telegramId };
}

/** Аргумент `public.admin_update_location` (миграция location_edit). */
export function buildUpdateLocationPayload(
  clientId: string,
  locationId: string,
  updatedAt: string,
  location: LocationData,
  admin: Admin,
) {
  return {
    client_id: clientId,
    location_id: locationId,
    updated_at: updatedAt,
    location: columnsOf(location),
    updated_by_tg_id: admin.telegramId,
  };
}

const UPDATE_ERRORS: Record<string, ClientAdminErrorCode> = {
  conflict: "conflict",
  location_not_found: "not_found",
};

/** Код по ошибке `admin_update_location`; незнакомая — `server_error`. */
export function locationErrorCode(error: { message: string }): ClientAdminErrorCode {
  return Object.hasOwn(UPDATE_ERRORS, error.message) ? UPDATE_ERRORS[error.message] : "server_error";
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** Услуга, где точка — своя цена и/или «Откуда по умолчанию». */
export type PickupRef = { name: string; price: boolean; byDefault: boolean };

/**
 * Что уберёт снятый флажок — те же условия, что у `admin_update_location`: только услуги без своих
 * ролей точек (P-59). У остальных роль точки задаётся в самой услуге, тип точки их не касается.
 * `pickup` — снят «Забираем отсюда», `delivery` — снят «Привозим сюда» (названия услуг).
 */
export function locationRefs(
  options: readonly { name: string; tariffParams: unknown; formDefaults: unknown }[],
  locationId: string,
): { pickup: PickupRef[]; delivery: string[] } {
  const typed = options
    .map((option) => ({ ...option, defaults: asRecord(option.formDefaults) }))
    .filter(({ defaults }) => !("points" in defaults));
  return {
    pickup: typed.flatMap(({ name, tariffParams, defaults }) => {
      const price = Object.hasOwn(asRecord(asRecord(tariffParams).byLocation), locationId);
      const byDefault = defaults.pickupLocationId === locationId;
      return price || byDefault ? [{ name, price, byDefault }] : [];
    }),
    delivery: typed.filter(({ defaults }) => defaults.deliveryLocationId === locationId).map(({ name }) => name),
  };
}
