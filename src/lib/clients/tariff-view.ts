import { isTariffValid, QUOTE_TARIFF_KIND, tariffExtras } from "../pricing/tariffs/index.ts";
import type { TariffLine, TariffView } from "./view.ts";

type Slot = { slug: string; label: string; base_price: number };
type Location = { id: string; name: string };
type PriceTable = Record<string, number>;

/**
 * Тариф клиента для показа. Проверяется той же функцией, что при сохранении: тариф, который
 * не даст заказать, админ видит как ошибку, а не как цену.
 */
export function describeTariff(
  kind: string,
  params: unknown,
  slots: readonly Slot[],
  locations: readonly Location[],
): TariffView {
  const refs = { slotSlugs: slots.map((s) => s.slug), locationIds: locations.map((l) => l.id) };
  if (!isTariffValid(kind, params, refs)) return { valid: false };
  if (kind === QUOTE_TARIFF_KIND) return { valid: true, negotiated: true, lines: [], byLocation: [], buyout: null };
  const buyout = tariffExtras(kind, params)?.buyout ?? null;

  if (kind === "flat") {
    const { price } = params as { price: number };
    return { valid: true, lines: [{ label: "Любое время", price, base: false }], byLocation: [], buyout };
  }

  const table = params as { default: PriceTable; byLocation?: Record<string, PriceTable> };
  const lines = slots.map((slot): TariffLine => {
    const own = table.default[slot.slug];
    return { label: slot.label, price: own ?? slot.base_price, base: own === undefined };
  });
  const byLocation = locations.flatMap((location) => {
    const own = table.byLocation?.[location.id] ?? {};
    const ownLines = slots
      .filter((slot) => own[slot.slug] !== undefined)
      .map((slot): TariffLine => ({ label: slot.label, price: own[slot.slug], base: false }));
    return ownLines.length > 0 ? [{ location: location.name, lines: ownLines }] : [];
  });
  return { valid: true, lines, byLocation, buyout };
}
