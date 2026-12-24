import { z } from "zod";
import { pointRolesOf, pointRolesSchema, type PointRoles } from "../options/points.ts";
import { isTariffValid, QUOTE_TARIFF_KIND } from "../pricing/tariffs/index.ts";
import {
  DEFAULT_OPTION_FORM_KIND,
  SERVICE_FORM_KINDS,
  SERVICE_NAME_MAX,
  type ClientAdminErrorCode,
  type ClientFieldErrors,
  type ServiceFormKind,
} from "./constants.ts";
import { fieldErrorsOf, prefixErrors } from "./field-errors.ts";
import { isLoadTime } from "./location.ts";
import { parseOption, type OptionData } from "./option.ts";
import type { EditLocationView, OptionFormView, ServiceEditView, SlotView } from "./view.ts";

// «➕ Услуга» в карточке клиента (ADR-0008 §8): уникальная опция клиента со своим названием
// и тарифом. Пока на форме «Доставка по городу»: «Забор» — та же форма с «Куда» по умолчанию.
// Роль каждой точки задаётся в услуге, а не в точке (P-59): магазин в развозе — «Откуда», в заборе — «Куда».

const nameSchema = z.string({ error: "required" }).trim().min(1, "required").max(SERVICE_NAME_MAX, "too_long");

const serviceSchema = z.object({
  /** Выдаёт форма: по нему функция БД узнаёт повторную отправку. */
  id: z.uuid({ error: "invalid" }),
  name: nameSchema,
  formKind: z.enum(SERVICE_FORM_KINDS, { error: "invalid" }).default(DEFAULT_OPTION_FORM_KIND),
});

/** «Задача» (P-62): цену каждого заказа назначает менеджер — ни тарифа, ни ролей точек. */
const QUOTE_OPTION = { tariffKind: QUOTE_TARIFF_KIND, tariffParams: {}, formDefaults: {} } as const;
type ServiceOptionData = OptionData | typeof QUOTE_OPTION;
type ParsedOption = ServiceOption | { ok: true; option: typeof QUOTE_OPTION };

const isTaskForm = (formKind: unknown) => formKind === "task";

/** Роли точек в этой услуге; без них — ни одной точки, только адреса. Отдельно: ошибка в названии их не сбрасывает. */
const pointsSchema = pointRolesSchema.default({ pickup: [], delivery: [] });

export type NewService = z.output<typeof serviceSchema> & { formKind: ServiceFormKind; option: ServiceOptionData };

export type ParsedNewService = { ok: true; data: NewService } | { ok: false; fieldErrors: ClientFieldErrors };

type ServiceLocation = { id: string };

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

type ServiceOption = { ok: true; option: OptionData } | { ok: false; fieldErrors: ClientFieldErrors };

/**
 * Роли точек и тариф услуги со своими ролями (P-59). Роль — только у точки из `locations`.
 * Свои цены и «Откуда по умолчанию» — у точек «Откуда» этой услуги, «Куда по умолчанию» — у её точек «Куда».
 */
function parseRolesOption(raw: unknown, slotSlugs: readonly string[], locations: readonly ServiceLocation[]): ServiceOption {
  const points = pointsSchema.safeParse(asRecord(raw).points);
  const known = new Set(locations.map((location) => location.id));
  const roles: PointRoles = {
    pickup: [...new Set(points.success ? points.data.pickup : [])],
    delivery: [...new Set(points.success ? points.data.delivery : [])],
  };
  const rolesOk = points.success && [...roles.pickup, ...roles.delivery].every((id) => known.has(id));
  const option = parseOption(asRecord(raw).option, { slotSlugs, locationIds: roles.pickup }, roles.delivery);
  if (rolesOk && option.ok) {
    return { ok: true, option: { ...option.option, formDefaults: { ...option.option.formDefaults, points: roles } } };
  }
  return {
    ok: false,
    fieldErrors: {
      ...(rolesOk ? {} : { points: "invalid" as const }),
      ...(option.ok ? {} : prefixErrors("option", option.fieldErrors)),
    },
  };
}

/** Тариф услуги без своих ролей: «Откуда» и «Куда» — по типу точек (P-56), как у «Доставки по городу». */
function parseKindsOption(
  raw: unknown,
  slotSlugs: readonly string[],
  locations: readonly (ServiceLocation & { isPickup: boolean; isDropoff: boolean })[],
): ServiceOption {
  const ids = (fits: (location: { isPickup: boolean; isDropoff: boolean }) => boolean) =>
    locations.filter(fits).map((location) => location.id);
  const option = parseOption(asRecord(raw).option, { slotSlugs, locationIds: ids((l) => l.isPickup) }, ids((l) => l.isDropoff));
  return option.ok ? option : { ok: false, fieldErrors: prefixErrors("option", option.fieldErrors) };
}

/** `slotSlugs` — слоты из БД, `locations` — включённые точки клиента из БД. */
export function parseNewService(
  raw: unknown,
  slotSlugs: readonly string[],
  locations: readonly ServiceLocation[],
): ParsedNewService {
  const main = serviceSchema.safeParse(raw);
  const option: ParsedOption = isTaskForm(asRecord(raw).formKind)
    ? { ok: true, option: QUOTE_OPTION }
    : parseRolesOption(raw, slotSlugs, locations);
  if (main.success && option.ok) return { ok: true, data: { ...main.data, option: option.option } };
  return {
    ok: false,
    fieldErrors: { ...(main.success ? {} : fieldErrorsOf(main.error)), ...(option.ok ? {} : option.fieldErrors) },
  };
}

export type EditedService = { name: string; option: ServiceOptionData };

export type ParsedServiceEdit =
  | { ok: true; data: EditedService; updatedAt: string }
  | { ok: false; code: "validation"; fieldErrors: ClientFieldErrors }
  | { ok: false; code: "conflict" };

/**
 * Правка услуги. `locations` — все точки клиента, отключённые тоже: их роли и цены сохраняются.
 * `hasRoles` — у услуги в базе свои роли точек; иначе роли из формы не читаются. У «Задачи»
 * (`formKind` из базы) — только название. Без времени загрузки строку не сверить с базой — как при чужой правке.
 */
export function parseServiceEdit(
  raw: unknown,
  slotSlugs: readonly string[],
  locations: readonly (ServiceLocation & { isPickup: boolean; isDropoff: boolean })[],
  hasRoles: boolean,
  formKind: string = DEFAULT_OPTION_FORM_KIND,
): ParsedServiceEdit {
  const input = asRecord(raw);
  if (!isLoadTime(input.updatedAt)) return { ok: false, code: "conflict" };
  const name = nameSchema.safeParse(input.name);
  const option: ParsedOption = isTaskForm(formKind)
    ? { ok: true, option: QUOTE_OPTION }
    : hasRoles
      ? parseRolesOption(raw, slotSlugs, locations)
      : parseKindsOption(raw, slotSlugs, locations);
  if (name.success && option.ok) return { ok: true, data: { name: name.data, option: option.option }, updatedAt: input.updatedAt };
  return {
    ok: false,
    code: "validation",
    fieldErrors: {
      ...(name.success ? {} : prefixErrors("name", fieldErrorsOf(name.error))),
      ...(option.ok ? {} : option.fieldErrors),
    },
  };
}

/**
 * Новые значения строки `client_options`. Название каталога своим не хранится. Адрес забора по
 * умолчанию (`pickupAddress`) форма не показывает — он заведён через SQL и остаётся как был.
 */
export function buildServiceUpdate(
  { name, option }: EditedService,
  current: { catalogName: string; formDefaults: unknown },
  admin: { telegramId: number },
) {
  const { pickupAddress } = asRecord(current.formDefaults);
  return {
    custom_name: name === current.catalogName ? null : name,
    tariff_kind: option.tariffKind,
    tariff_params: option.tariffParams,
    form_defaults: { ...(typeof pickupAddress === "string" ? { pickupAddress } : {}), ...option.formDefaults },
    updated_by_tg_id: admin.telegramId,
  };
}

const objectOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** Цена для поля: «150,5». Не число — пусто. */
const priceText = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? String(value).replace(".", ",") : "";

const priceTexts = (table: unknown) =>
  Object.fromEntries(
    Object.entries(objectOf(table))
      .map(([slug, price]) => [slug, priceText(price)] as const)
      .filter(([, text]) => text !== ""),
  );

/** Поля тарифа из `tariff_params` и `form_defaults`. Битые значения — пустые поля, а не ошибка. */
export function optionFormOf(kind: string, params: unknown, defaults: unknown): OptionFormView {
  const tariff = objectOf(params);
  const extras = objectOf(tariff.extras);
  const formDefaults = objectOf(defaults);
  const id = (value: unknown) => (typeof value === "string" ? value : "");
  const flat = kind === "flat";
  return {
    tariffKind: flat ? "flat" : "slot_table",
    price: flat ? priceText(tariff.price) : "",
    prices: flat ? {} : priceTexts(tariff.default),
    locationPrices: flat
      ? {}
      : Object.fromEntries(Object.entries(objectOf(tariff.byLocation)).map(([locationId, table]) => [locationId, priceTexts(table)])),
    pickupLocationId: id(formDefaults.pickupLocationId),
    deliveryLocationId: id(formDefaults.deliveryLocationId),
    buyoutFee: priceText(extras.buyoutFee),
    buyoutLimit: priceText(extras.buyoutLimit),
  };
}

/** Строка услуги из базы для правки (`loadServiceRow`). */
export type ServiceRow = {
  id: string;
  name: string;
  catalogName: string;
  /** `service_options.form_kind`: у «Задачи» правится только название. */
  formKind: string;
  active: boolean;
  updatedAt: string;
  tariffKind: string;
  tariffParams: unknown;
  formDefaults: unknown;
  clientName: string;
  locations: EditLocationView[];
};

export const hasOwnRoles = (formDefaults: unknown) => "points" in objectOf(formDefaults);

export function serviceEditView(row: ServiceRow, slots: SlotView[]): ServiceEditView {
  const refs = { slotSlugs: slots.map((slot) => slot.slug), locationIds: row.locations.map((location) => location.id) };
  return {
    clientName: row.clientName,
    service: {
      id: row.id,
      name: row.name,
      formKind: row.formKind,
      active: row.active,
      updatedAt: row.updatedAt,
      hasRoles: hasOwnRoles(row.formDefaults),
      tariffValid: isTariffValid(row.tariffKind, row.tariffParams, refs),
    },
    form: {
      formKind: row.formKind === "task" ? "task" : "city_delivery",
      name: row.name,
      points: pointRolesOf(row.formDefaults) ?? { pickup: [], delivery: [] },
      option: optionFormOf(row.tariffKind, row.tariffParams, row.formDefaults),
    },
    locations: row.locations,
    slots,
  };
}

/** Аргумент `public.admin_add_client_service` (миграция client_services). */
export function buildServicePayload(clientId: string, { id, name, formKind, option }: NewService, admin: { telegramId: number }) {
  return {
    client_id: clientId,
    service: { id, name, form_kind: formKind },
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
