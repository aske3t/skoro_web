import { deliverOnce, type DeliveryResult } from "../notifications/deliver.ts";
import { saveOrderMessage } from "../orders/queries.ts";
import { loadOrderView } from "../orders/status.ts";
import { CARD_MAX_ATTEMPTS, findDeclinesWithoutReason, findOrdersWithoutCard } from "../orders/sweep.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { reportDecline } from "./order-admin.ts";
import { sendOrderCard } from "./order-messages.ts";
import { telegramErrorText } from "./telegram-errors.ts";

// Обход заказов раз в минуту (ADR-0006 §9): действия по правилам из `lib/orders/sweep.ts`.
// Каждое действие — через `notifications`, поэтому повторный запуск ничего не дублирует.

export type SweepSummary = {
  /** Правило 2: карточки, досланные в группу. */
  cardsResent: number;
  /** Правило 2: не ушли в этот раз, следующий запуск попробует снова. */
  cardsFailed: number;
  /** Правило 2: попытки кончились, карточку больше не шлём. */
  cardsGivenUp: number;
  /** Правило 3: отказы без причины, о которых админам сообщено «причина не указана». */
  declinesReported: number;
};

/** Правило 2 (P-49): досылка карточки, которой нет в группе. Дубль лучше потерянного заказа. */
async function resendCard(db: AdminClient, orderId: string): Promise<DeliveryResult> {
  return deliverOnce(
    db,
    { entity: "order", entityId: orderId, event: "card", channel: "telegram" },
    process.env.TELEGRAM_CHAT_ID ?? "",
    async () => {
      const order = await loadOrderView(db, orderId);
      if (!order) throw new Error("order not found");
      const card = await sendOrderCard(order);
      await saveOrderMessage(db, order.id, card.chatId, card.messageId);
    },
    new Date(),
    { maxAttempts: CARD_MAX_ATTEMPTS },
  );
}

export async function runOrderSweep(db: AdminClient, now: Date): Promise<SweepSummary> {
  const summary: SweepSummary = { cardsResent: 0, cardsFailed: 0, cardsGivenUp: 0, declinesReported: 0 };

  for (const orderId of await findOrdersWithoutCard(db, now)) {
    let result: DeliveryResult;
    try {
      result = await resendCard(db, orderId);
    } catch (error) {
      console.error(`[sweep] card resend failed, order ${orderId}:`, telegramErrorText(error));
      result = "failed";
    }
    if (result === "sent") summary.cardsResent += 1;
    else if (result === "exhausted") summary.cardsGivenUp += 1;
    else if (result === "failed") summary.cardsFailed += 1;
  }

  for (const decline of await findDeclinesWithoutReason(db, now)) {
    try {
      const order = await loadOrderView(db, decline.orderId);
      const result = await reportDecline(db, {
        orderId: decline.orderId,
        orderNumber: order?.number ?? null,
        optionName: order?.optionName ?? "Заказ",
        clientName: order?.clientName ?? "—",
        courierTgId: decline.courierTgId,
        courierName: decline.courierName,
        reason: null,
      });
      if (result === "sent") summary.declinesReported += 1;
    } catch (error) {
      console.error(`[sweep] decline report failed, order ${decline.orderId}:`, telegramErrorText(error));
    }
  }

  return summary;
}
