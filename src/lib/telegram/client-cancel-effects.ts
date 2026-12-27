import { escapeHtml } from "../html.ts";
import { listNotifications } from "../notifications/deliver.ts";
import { isAwaitingPrice } from "../orders/price-state.ts";
import { loadOrderView } from "../orders/status.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { botApi } from "./bot-api.ts";
import { renderOrderCard } from "./order-callbacks.ts";
import { notifyClientAboutOrder } from "./order-notify.ts";
import { reportCancelBeforeAgreement } from "./order-price.ts";
import { telegramErrorText } from "./telegram-errors.ts";

/**
 * После отмены клиентом (ADR-0005 §4): клиенту — то же сообщение и письмо, что при отмене админом;
 * карточка в группе правится; если заказ уже принял курьер — ответ на карточку с его упоминанием.
 * Договорной заказ до согласования цены (отказ от цены или отмена) карточки не имеет — сообщение
 * получают админы (ADR-0008 §6). Отмена уже записана, поэтому сбои здесь только логируются.
 */
export async function afterClientCancel(db: AdminClient, orderId: string): Promise<void> {
  const order = await loadOrderView(db, orderId);
  if (!order) return;

  await notifyClientAboutOrder(db, order, "cancelled");

  if (isAwaitingPrice(order.priceDeal.state)) {
    await reportCancelBeforeAgreement(db, order).catch((error: unknown) => {
      console.error("[telegram] admin notice on client cancel failed:", telegramErrorText(error));
    });
  }

  if (order.tgChatId === null || order.tgMessageId === null) return;
  const api = botApi("service");
  await renderOrderCard(
    api,
    { chatId: order.tgChatId, messageId: order.tgMessageId },
    order,
    await listNotifications(db, "order", order.id),
  );

  if (order.acceptedByTgId === null) return;
  const courier = `<a href="tg://user?id=${order.acceptedByTgId}">${escapeHtml(order.acceptedByName ?? "курьер")}</a>`;
  try {
    await api.sendMessage(order.tgChatId, `${courier}, заказ №${order.number ?? "—"} отменён клиентом.`, {
      parse_mode: "HTML",
      reply_parameters: { message_id: order.tgMessageId },
    });
  } catch (error) {
    console.error("[telegram] courier notice on client cancel failed:", telegramErrorText(error));
  }
}
