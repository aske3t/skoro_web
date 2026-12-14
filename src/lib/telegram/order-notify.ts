import { deliverOnce, type DeliveryResult } from "../notifications/deliver.ts";
import type { OrderEvent, OrderView } from "../orders/status.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { sendOrderStatus } from "./order-messages.ts";
import { telegramErrorText } from "./telegram-errors.ts";

export type ClientNotifyResult = DeliveryResult | "not_linked";

/**
 * Сообщение клиенту о статусе заказа от клиентского бота, через `notifications` (P-30).
 * Не бросает: статус уже изменён, сбой сообщения его не откатывает. Если клиент заблокировал бота,
 * ошибка остаётся в `notifications.last_error`, а под карточкой появится кнопка повтора.
 */
export async function notifyClientAboutOrder(
  db: AdminClient,
  order: OrderView,
  event: OrderEvent,
): Promise<ClientNotifyResult> {
  const telegramId = order.contactTelegramId;
  if (telegramId === null) return "not_linked";

  try {
    return await deliverOnce(
      db,
      { entity: "order", entityId: order.id, event, channel: "telegram" },
      String(telegramId),
      () => sendOrderStatus(telegramId, event, order.number),
    );
  } catch (error) {
    console.error(`[telegram] order ${order.id} ${event} notification failed:`, telegramErrorText(error));
    return "failed";
  }
}
