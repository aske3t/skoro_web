import type { z } from "zod";
import type { Quote } from "../types.ts";

/** Что нужно тарифу о заказе. Новые виды тарифов добавят сюда свои поля. */
export type TariffRequest = {
  slotSlug: string;
  locationId: string | null;
  /** Клиент отметил «Выкуп»: к цене добавляется комиссия из `extras` (ADR-0008 §4). */
  buyout?: boolean;
};

export type TariffSlot = { slug: string; label: string; base_price: number };

/** Данные из БД на момент расчёта. */
export type TariffContext = {
  slots: readonly TariffSlot[];
  optionName: string;
};

export type TariffResult = { ok: true; quote: Quote } | { ok: false; code: "tariff_invalid" };

/** На что тариф может ссылаться при сохранении: слоты из БД и точки этого клиента. */
export type TariffRefs = { slotSlugs: readonly string[]; locationIds: readonly string[] };

/**
 * Вид тарифа (ADR-0006 §2). `quote` — чистая функция; `null` значит, что параметры не подходят к данным.
 * Схема видит параметры без `extras`: доплаты разбирает реестр, одинаково для всех видов.
 */
export type TariffKind<P> = {
  schema: z.ZodType<P>;
  quote: (params: P, request: TariffRequest, context: TariffContext) => Quote | null;
  /** Все слоты и точки из параметров существуют. Нет метода — параметры ни на что не ссылаются. */
  refsValid?: (params: P, refs: TariffRefs) => boolean;
};
