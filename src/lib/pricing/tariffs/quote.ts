import { z } from "zod";
import type { TariffKind } from "./types.ts";

/** Вид тарифа с договорной ценой: цену каждого заказа назначает менеджер (P-62). */
export const QUOTE_TARIFF_KIND = "quote";

const schema = z.strictObject({});

/**
 * Договорная цена (P-62). Параметров нет, считать нечего: заказ создаётся без цены и ждёт менеджера.
 * Расчёт всегда `null` — заказ по такому тарифу идёт мимо `quoteTariff` (place-order.ts).
 */
export const quote: TariffKind<z.output<typeof schema>> = {
  schema,
  quote: () => null,
};
