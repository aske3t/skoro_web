// Договорная цена (ADR-0008 §6, P-62): состояния и лимиты. Без zod и базы — модуль импортируют
// страницы админки и тексты бота.

export const PRICE_STATES = ["fixed", "awaiting_price", "awaiting_confirmation", "agreed"] as const;
export type PriceState = (typeof PRICE_STATES)[number];

/** Цена ещё не согласована: курьеры заказ не видят, клиент может его отменить. */
export const AWAITING_PRICE_STATES = ["awaiting_price", "awaiting_confirmation"] as const;

export function isAwaitingPrice(state: string | null | undefined): boolean {
  return state === "awaiting_price" || state === "awaiting_confirmation";
}

/** `orders.price_note` (check ≤ 1000 знаков). */
export const PRICE_NOTE_MAX = 1000;

/** Кто согласовал: сам клиент или админ за него (договорились по телефону). */
export type PriceConfirmedBy = "client" | "admin";

/** Договорная цена заказа; у обычного заказа `state = "fixed"`, остальное пусто. */
export type PriceDeal = {
  state: PriceState;
  /** Цена, которую назначил менеджер; в `orders.price` — после согласования. */
  offered: number | null;
  note: string | null;
  setByTgId: number | null;
  setAt: string | null;
  confirmedBy: PriceConfirmedBy | null;
  confirmedByTgId: number | null;
  confirmedAt: string | null;
};

export const FIXED_PRICE_DEAL: PriceDeal = {
  state: "fixed",
  offered: null,
  note: null,
  setByTgId: null,
  setAt: null,
  confirmedBy: null,
  confirmedByTgId: null,
  confirmedAt: null,
};

export function toPriceState(value: string | null | undefined): PriceState {
  return (PRICE_STATES as readonly string[]).includes(value ?? "") ? (value as PriceState) : "fixed";
}

/**
 * Метка предложения цены для кнопок клиента: миллисекунды `price_set_at`. Кнопка старой цены после
 * новой не подтвердит другую сумму.
 */
export function offerStamp(setAt: string | null): number | null {
  if (!setAt) return null;
  const ms = Date.parse(setAt);
  return Number.isFinite(ms) ? ms : null;
}

/** Цена в кронах: «450», «220,50». */
export function formatCzk(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(".", ",");
}
