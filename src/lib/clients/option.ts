import { z } from "zod";
import { optionalText } from "../leads/schema.ts";
import { getFormKind } from "../options/forms/index.ts";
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
});

export type OptionInput = z.input<typeof inputSchema>;

export type PriceTable = Record<string, number>;
export type OptionData = {
  tariffKind: TariffKindName;
  tariffParams: { price: number } | { default: PriceTable; byLocation?: Record<string, PriceTable> };
  formDefaults: { pickupLocationId?: string };
};

export type ParsedOption = { ok: true; option: OptionData } | { ok: false; fieldErrors: ClientFieldErrors };

export function parseOption(raw: unknown, refs: TariffRefs): ParsedOption {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsOf(parsed.error) };
  const input = parsed.data;
  const errors: ClientFieldErrors = {};

  const readPrice = (value: string | undefined, path: string, required: boolean): number | null => {
    const text = (value ?? "").trim();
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
  if (input.tariffKind === "flat") {
    tariffParams = { price: readPrice(input.price, "price", true) ?? 0 };
  } else {
    // Расчёт подставил бы вместо пустой цены базовую цену слота — в админке это почти всегда пропуск.
    const byLocation = Object.entries(input.locationPrices)
      .map(([id, values]) => [id, readTable(values, `locationPrices.${id}`, false)] as const)
      .filter(([, table]) => Object.keys(table).length > 0);
    tariffParams = {
      default: readTable(input.prices, "prices", true),
      ...(byLocation.length > 0 ? { byLocation: Object.fromEntries(byLocation) } : {}),
    };
  }

  const formDefaults: OptionData["formDefaults"] = input.pickupLocationId
    ? { pickupLocationId: input.pickupLocationId }
    : {};
  const defaultsOk = getFormKind(DEFAULT_OPTION_FORM_KIND)?.defaultsSchema.safeParse(formDefaults).success;
  if (!defaultsOk || (input.pickupLocationId && !refs.locationIds.includes(input.pickupLocationId))) {
    errors.pickupLocationId = "invalid";
  }

  if (Object.keys(errors).length === 0 && !isTariffValid(input.tariffKind, tariffParams, refs)) {
    errors.tariffKind = "invalid";
  }
  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return { ok: true, option: { tariffKind: input.tariffKind, tariffParams, formDefaults } };
}
