import { splitExtras, type TariffExtras } from "./extras.ts";
import { flat } from "./flat.ts";
import { quote } from "./quote.ts";
import { slotTable } from "./slot-table.ts";
import type { TariffContext, TariffKind, TariffRefs, TariffRequest, TariffResult } from "./types.ts";

export type { TariffExtras } from "./extras.ts";
export { QUOTE_TARIFF_KIND } from "./quote.ts";
export type { TariffContext, TariffRefs, TariffRequest, TariffResult, TariffSlot } from "./types.ts";

type Runner = {
  quote: (rawParams: unknown, request: TariffRequest, context: TariffContext) => TariffResult;
  valid: (rawParams: unknown, refs: TariffRefs) => boolean;
  extras: (rawParams: unknown) => TariffExtras | null;
};

const INVALID = { ok: false, code: "tariff_invalid" } as const;

function runner<P>(tariff: TariffKind<P>): Runner {
  const parse = (rawParams: unknown) => {
    const split = splitExtras(rawParams);
    const parsed = split && tariff.schema.safeParse(split.params);
    return split && parsed?.success ? { params: parsed.data, extras: split.extras } : null;
  };

  return {
    quote(rawParams, request, context) {
      const parsed = parse(rawParams);
      if (!parsed) return INVALID;

      const quote = tariff.quote(parsed.params, request, context);
      if (!quote) return INVALID;
      if (!request.buyout) return { ok: true, quote };

      // Выкуп без комиссии в тарифе: форма его не показывает, значит, запрос подделан или тариф изменился.
      const { buyout } = parsed.extras;
      if (!buyout) return INVALID;
      return {
        ok: true,
        quote: {
          ...quote,
          total: quote.total + buyout.fee,
          breakdown: [...quote.breakdown, { label: "Выкуп", amount: buyout.fee, kind: "buyout_fee" }],
        },
      };
    },
    valid(rawParams, refs) {
      const parsed = parse(rawParams);
      return parsed !== null && (tariff.refsValid?.(parsed.params, refs) ?? true);
    },
    extras(rawParams) {
      return parse(rawParams)?.extras ?? null;
    },
  };
}

// Реестр видов тарифов: новый вид добавляется кодом, схема БД не меняется (ADR-0006 §2).
const TARIFFS = new Map<string, Runner>([
  ["slot_table", runner(slotTable)],
  ["flat", runner(flat)],
  ["quote", runner(quote)],
]);

/**
 * Расчёт по тарифу опции. Параметры проверяются при каждом расчёте: они лежат в БД
 * и правятся руками. Неизвестный вид или битые параметры → `tariff_invalid`.
 */
export function quoteTariff(
  kind: string,
  rawParams: unknown,
  request: TariffRequest,
  context: TariffContext,
): TariffResult {
  return TARIFFS.get(kind)?.quote(rawParams, request, context) ?? INVALID;
}

/**
 * Проверка тарифа при сохранении в админке (ADR-0007 §3) — той же схемой, что и расчёт,
 * плюс ссылки: слоты есть в БД, точки принадлежат клиенту.
 */
export function isTariffValid(kind: string, rawParams: unknown, refs: TariffRefs): boolean {
  return TARIFFS.get(kind)?.valid(rawParams, refs) ?? false;
}

/** Доплаты тарифа для формы и заказа (ADR-0008 §4); `null` — тариф заполнен с ошибкой. */
export function tariffExtras(kind: string, rawParams: unknown): TariffExtras | null {
  return TARIFFS.get(kind)?.extras(rawParams) ?? null;
}
