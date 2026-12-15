import { EMAIL_LOGO_CID, EMAIL_LOGO_PNG_BASE64 } from "../email/logo.ts";
import { buildOrderStatusEmail } from "../email/order-status.ts";
import { sendEmail } from "../email/resend.ts";
import { deliverOnce, type DeliveryResult } from "../notifications/deliver.ts";
import type { OrderEvent, OrderView } from "../orders/status.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { sendOrderStatus } from "./order-messages.ts";
import { telegramErrorText } from "./telegram-errors.ts";

/** `skipped` — канала у контакта нет: не привязан Telegram или не указан email. */
export type ChannelResult = DeliveryResult | "skipped";
export type ClientNotifyResult = { telegram: ChannelResult; email: ChannelResult };

async function viaTelegram(db: AdminClient, order: OrderView, event: OrderEvent): Promise<ChannelResult> {
  const telegramId = order.contactTelegramId;
  if (telegramId === null) return "skipped";
  try {
    return await deliverOnce(
      db,
      { entity: "order", entityId: order.id, event, channel: "telegram" },
      String(telegramId),
      () => sendOrderStatus(telegramId, event, order.number),
    );
  } catch (error) {
    console.error(`[telegram] order ${order.id} ${event} telegram notification failed:`, telegramErrorText(error));
    return "failed";
  }
}

async function viaEmail(db: AdminClient, order: OrderView, event: OrderEvent): Promise<ChannelResult> {
  const to = order.contactEmail?.trim();
  if (!to) return "skipped";
  try {
    return await deliverOnce(db, { entity: "order", entityId: order.id, event, channel: "email" }, to, async () => {
      const sent = await sendEmail({
        to,
        ...buildOrderStatusEmail(order, event),
        // Страховка от дубля, если письмо ушло, а факт в `notifications` не записался.
        idempotencyKey: `order-${event}/${order.id}`,
        attachments: [{ filename: "skoro.png", contentBase64: EMAIL_LOGO_PNG_BASE64, contentId: EMAIL_LOGO_CID }],
      });
      // Код (`not_configured` / `failed`) попадает в `notifications.last_error`.
      if (!sent.ok) throw new Error(`email ${sent.code}`);
    });
  } catch (error) {
    console.error(`[email] order ${order.id} ${event} email notification failed:`, telegramErrorText(error));
    return "failed";
  }
}

/**
 * Клиенту о статусе заказа (ADR-0006 §7): сообщение от клиентского бота и письмо, параллельно.
 * Каждая пара «событие + канал» уходит ровно один раз через `notifications` (P-30).
 * Не бросает: статус уже изменён, сбой уведомления его не откатывает — под карточкой будет кнопка повтора.
 */
export async function notifyClientAboutOrder(
  db: AdminClient,
  order: OrderView,
  event: OrderEvent,
): Promise<ClientNotifyResult> {
  const [telegram, email] = await Promise.all([viaTelegram(db, order, event), viaEmail(db, order, event)]);
  return { telegram, email };
}
