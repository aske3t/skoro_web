import { ORDER_ACTIONS, type OrderAction } from "../orders/status.ts";

/**
 * callback_data кнопок карточки заказа: `order:<action>:<uuid>` (ADR-0005 §4).
 * Лимит Telegram — 64 байта; самое длинное, `order:deliver:` + uuid, — 50.
 * Действия — переходы статуса, `refuse` (отказ курьера, статус не меняется) и `notify` (повтор уведомления клиенту).
 */
export { ORDER_ACTIONS, type OrderAction };

export const ORDER_CALLBACK_ACTIONS = [...ORDER_ACTIONS, "refuse", "notify"] as const;
export type OrderCallbackAction = (typeof ORDER_CALLBACK_ACTIONS)[number];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildOrderCallback(action: OrderCallbackAction, orderId: string): string {
  return `order:${action}:${orderId}`;
}

/** null — данные не наши или повреждены. */
export function parseOrderCallback(
  data: string | undefined,
): { action: OrderCallbackAction; orderId: string } | null {
  const [kind, action, orderId, ...rest] = (data ?? "").split(":");
  if (kind !== "order" || rest.length > 0) return null;
  if (!ORDER_CALLBACK_ACTIONS.includes(action as OrderCallbackAction)) return null;
  if (!orderId || !UUID_RE.test(orderId)) return null;
  return { action: action as OrderCallbackAction, orderId: orderId.toLowerCase() };
}
