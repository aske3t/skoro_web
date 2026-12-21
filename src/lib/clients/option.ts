import { z } from "zod";
import { optionalText } from "../leads/schema.ts";
import { getFormKind } from "../options/forms/index.ts";
import type { PointRoles } from "../options/points.ts";
import { isTariffValid, type TariffRefs } from "../pricing/tariffs/index.ts";
import { DEFAULT_OPTION_FORM_KIND, TARIFF_KINDS, type ClientFieldErrors, type TariffKindName } from "./constants.ts";
import { fieldErrorsOf } from "./field-errors.ts";

// Тариф и предзаполнение опции: из полей формы — в `tariff_params` и `form_defaults`.
// Последнее слово за реестрами тарифов и форм: те же схемы работают при расчёте и заказе.

const PRICE_RE = /^\d{1,6}(?:[.,]\d{1,2})?$/;

/** Цены — как введены: «220», «220,50». Пустая цена точки значит «как у всех». */
const inputSchema = z.object({
  tariffKind: z.enum(TARIFF_KINDS, { error: "invalid" }),
  price: z.string().default(""),
  prices: z.record(z.string(), z.string()).default({}),
  locationPrices: z.record(z.string(), z.record(z.string(), z.string())).default({}),
  pickupLocationId: optionalText(64),
  // Выкуп (ADR-0008 §4): комиссия и лимит — оба или ни одного.
  buyoutFee: z.string().default(""),
  buyoutLimit: z.string().default(""),
  /** «Куда» по умолчанию — пункт приёма клиента: так из той же формы получается услуга «Забор». */
  deliveryLocationId: optionalText(64),
});

export type OptionInput = z.input<typeof inputSchema>;

export type PriceTable = Record<string, number>;
export type TariffExtrasData = { buyoutFee: number; buyoutLimit: number };
export type OptionData = {
  tariffKind: TariffKindName;
  tariffParams: ({ price: number } | { default: PriceTable; byLocation?: Record<string, PriceTable> }) & {
    extras?: TariffExtrasData;
  };
  /** `points` — роли точек в услуге (P-59): пишет форма «➕ Услуга», не `parseOption`. */
  formDefaults: { pickupLocationId?: string; deliveryLocationId?: string; points?: PointRoles };
};

export type ParsedOption = { ok: true; option: OptionData } | { ok: false; fieldErrors: ClientFieldErrors };

/** `refs.locationIds` — точки забора клиента, `dropoffIds` — его пункты приёма (P-56). */
export function parseOption(raw: unknown, refs: TariffRefs, dropoffIds: readonly string[] = []): ParsedOption {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsOf(parsed.error) };
  const input = parsed.data;
  const errors: ClientFieldErrors = {};

  const readPrice = (value: string | undefined, path: string, required: boolean): number | null => {
    // Пробелы — разделитель тысяч: «3 000».
    const text = (value ?? "").replace(/[\s\u00a0]/g, "");
    if (!text) {
      if (required) errors[path] = "required";
      return null;
    }
    if (PRICE_RE.test(text)) return Number(text.replace(",", "."));
    errors[path] = "invalid";
    return null;
  };

  const readTable = (values: Record<string, string>, path: string, required: boolean): PriceTable => {
    const table: PriceTable = {};
    // Слаги не из БД тоже читаются: их отклонит реестр, а не молча отбросит форма.
    for (const slug of new Set([...refs.slotSlugs, ...Object.keys(values)])) {
      const price = readPrice(values[slug], `${path}.${slug}`, required);
      if (price !== null) table[slug] = price;
    }
    return table;
  };

  let tariffParams: OptionData["tariffParams"];
  const hasFee = input.buyoutFee.trim() !== "";
  const hasLimit = input.buyoutLimit.trim() !== "";
  const buyoutFee = readPrice(input.buyoutFee, "buyoutFee", hasLimit);
  const buyoutLimit = readPrice(input.buyoutLimit, "buyoutLimit", hasFee);
  if (buyoutLimit === 0) errors.buyoutLimit = "invalid";
  const extras = buyoutFee !== null && buyoutLimit ? { extras: { buyoutFee, buyoutLimit } } : {};

  if (input.tariffKind === "flat") {
    tariffParams = { price: readPrice(input.price, "price", true) ?? 0, ...extras };
  } else {
    // Расчёт подставил бы вместо пустой цены базовую цену слота — в админке это почти всегда пропуск.
    const byLocation = Object.entries(input.locationPrices)
      .map(([id, values]) => [id, readTable(values, `locationPrices.${id}`, false)] as const)
      .filter(([, table]) => Object.keys(table).length > 0);
    tariffParams = {
      default: readTable(input.prices, "prices", true),
      ...(byLocation.length > 0 ? { byLocation: Object.fromEntries(byLocation) } : {}),
      ...extras,
    };
  }

  const formDefaults: OptionData["formDefaults"] = {
    ...(input.pickupLocationId ? { pickupLocationId: input.pickupLocationId } : {}),
    ...(input.deliveryLocationId ? { deliveryLocationId: input.deliveryLocationId } : {}),
  };
  const defaultsSchema = getFormKind(DEFAULT_OPTION_FORM_KIND)?.defaultsSchema;
  const defaultOk = (key: keyof OptionData["formDefaults"]) =>
    defaultsSchema?.safeParse(key in formDefaults ? { [key]: formDefaults[key] } : {}).success ?? false;
  if (!defaultOk("pickupLocationId") || (input.pickupLocationId && !refs.locationIds.includes(input.pickupLocationId))) {
    errors.pickupLocationId = "invalid";
  }
  if (!defaultOk("deliveryLocationId") || (input.deliveryLocationId && !dropoffIds.includes(input.deliveryLocationId))) {
    errors.deliveryLocationId = "invalid";
  }

  if (Object.keys(errors).length === 0 && !isTariffValid(input.tariffKind, tariffParams, refs)) {
    errors.tariffKind = "invalid";
  }
  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return { ok: true, option: { tariffKind: input.tariffKind, tariffParams, formDefaults } };
}
