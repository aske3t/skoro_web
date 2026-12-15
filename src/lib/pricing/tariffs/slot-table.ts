import { z } from "zod";
import type { TariffKind } from "./types.ts";

const priceTable = z.record(z.string(), z.number().nonnegative());

// Строгая схема: тариф правят руками, опечатка в ключе не должна молча менять цену.
const schema = z.strictObject({
  default: priceTable,
  byLocation: z.record(z.uuid(), priceTable).optional(),
});

export type SlotTableParams = z.output<typeof schema>;

/** Неизвестный слаг — опечатка: без этой проверки клиент молча получил бы базовую цену. */
function slotsKnown(params: SlotTableParams, slugs: readonly string[]): boolean {
  const known = new Set(slugs);
  const tables = [params.default, ...Object.values(params.byLocation ?? {})];
  return tables.every((table) => Object.keys(table).every((slug) => known.has(slug)));
}

/**
 * Цена по слоту и точке (ADR-0006 §2).
 * Порядок поиска: точка × слот → `default` × слот → `delivery_slots.base_price`.
 */
export const slotTable: TariffKind<SlotTableParams> = {
  schema,
  quote(params, request, context) {
    const slot = context.slots.find((s) => s.slug === request.slotSlug);
    if (!slot) return null;

    if (!slotsKnown(params, context.slots.map((s) => s.slug))) return null;

    const atLocation = request.locationId ? params.byLocation?.[request.locationId]?.[slot.slug] : undefined;
    const amount = atLocation ?? params.default[slot.slug] ?? slot.base_price;

    return {
      total: amount,
      currency: "CZK",
      breakdown: [{ label: slot.label, amount }],
      pricingVersion: "slot_table/1",
    };
  },
  refsValid(params, refs) {
    return (
      slotsKnown(params, refs.slotSlugs) &&
      Object.keys(params.byLocation ?? {}).every((id) => refs.locationIds.includes(id))
    );
  },
};
