import { deliverOnce, listNotifications, type DeliveryResult } from "../notifications/deliver.ts";
import { findExpiredMedia, removeMedia } from "../orders/media.ts";
import { loadOrderView } from "../orders/status.ts";
import {
  CARD_MAX_ATTEMPTS,
  ESCALATION_MAX_ATTEMPTS,
  findDeclinesWithoutReason,
  findEscalationsToReport,
  findOrdersToEscalate,
  findOrdersWithoutCard,
  findPriceRemindersToSend,
  findPriceRequestsToSend,
  markEscalated,
  PRICE_REQUEST_MAX_ATTEMPTS,
} from "../orders/sweep.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { botApi } from "./bot-api.ts";
import { reportDecline, reportEscalation } from "./order-admin.ts";
import { renderOrderCard } from "./order-callbacks.ts";
import { reportPriceReminder, reportPriceRequest } from "./order-price.ts";
import { sendCardWithMedia } from "./price-effects.ts";
import { telegramErrorText } from "./telegram-errors.ts";

// Обход заказов раз в минуту (ADR-0006 §9): действия по правилам из `lib/orders/sweep.ts`.
// Каждое действие — через `notifications`, поэтому повторный запуск ничего не дублирует.

export type SweepSummary = {
  /** Правило 1: заказы, о передаче которых менеджеру сообщено в чат админов. */
  escalated: number;
  /** Правило 2: карточки, досланные в группу. */
  cardsResent: number;
  /** Правило 2: не ушли в этот раз, следующий запуск попробует снова. */
  cardsFailed: number;
  /** Правило 2: попытки кончились, карточку больше не шлём. */
  cardsGivenUp: number;
  /** Правило 3: отказы без причины, о которых админам сообщено «причина не указана». */
  declinesReported: number;
  /** Правило 4 (P-62): досланные в чат админов «Нужна цена». */
  priceRequestsSent: number;
  /** Правило 6 (ADR-0008 §6): напоминания «заказ ждёт цену 30 минут». */
  priceRemindersSent: number;
  /** Правило 5 (P-62): удалённые по сроку фото и видео заказов. */
  mediaRemoved: number;
};

/**
 * Правило 2 (P-49): досылка карточки, которой нет в группе. Дубль лучше потерянного заказа. Событие
 * то же, что у карточки после согласования цены: у договорного заказа с ней уходят фото и видео.
 */
async function resendCard(db: AdminClient, orderId: string): Promise<DeliveryResult> {
  return deliverOnce(
    db,
    { entity: "order", entityId: orderId, event: "card", channel: "telegram" },
    process.env.TELEGRAM_CHAT_ID ?? "",
    async () => {
      const order = await loadOrderView(db, orderId);
      if (!order) throw new Error("order not found");
      await sendCardWithMedia(db, order);
    },
    new Date(),
    { maxAttempts: CARD_MAX_ATTEMPTS },
  );
}

export async function runOrderSweep(db: AdminClient, now: Date): Promise<SweepSummary> {
  const summary: SweepSummary = {
    escalated: 0,
    cardsResent: 0,
    cardsFailed: 0,
    cardsGivenUp: 0,
    declinesReported: 0,
    priceRequestsSent: 0,
    priceRemindersSent: 0,
    mediaRemoved: 0,
  };

  // Правило 1: отметка «передан менеджеру», затем сообщение в чат админов. Разделены, чтобы
  // сбой сообщения не потерял передачу: следующий запуск дошлёт его.
  for (const orderId of await findOrdersToEscalate(db, now)) {
    try {
      await markEscalated(db, orderId, now);
    } catch (error) {
      console.error(`[sweep] escalation mark failed, order ${orderId}:`, telegramErrorText(error));
    }
  }
  for (const orderId of await findEscalationsToReport(db, now)) {
    try {
      const order = await loadOrderView(db, orderId);
      if (!order) continue;
      const result = await reportEscalation(db, order, ESCALATION_MAX_ATTEMPTS);
      if (result !== "sent") continue;
      summary.escalated += 1;
      if (order.tgChatId !== null && order.tgMessageId !== null) {
        await renderOrderCard(
          botApi("service"),
          { chatId: order.tgChatId, messageId: order.tgMessageId },
          order,
          await listNotifications(db, "order", order.id),
        );
      }
    } catch (error) {
      console.error(`[sweep] escalation report failed, order ${orderId}:`, telegramErrorText(error));
    }
  }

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

  for (const orderId of await findPriceRequestsToSend(db, now)) {
    try {
      const result = await reportPriceRequest(db, orderId, PRICE_REQUEST_MAX_ATTEMPTS);
      if (result === "sent") summary.priceRequestsSent += 1;
    } catch (error) {
      console.error(`[sweep] price request failed, order ${orderId}:`, telegramErrorText(error));
    }
  }

  // Правило 6: цену не назначили за 30 минут — одно напоминание.
  for (const orderId of await findPriceRemindersToSend(db, now)) {
    try {
      const order = await loadOrderView(db, orderId);
      if (!order) continue;
      const result = await reportPriceReminder(db, order, PRICE_REQUEST_MAX_ATTEMPTS);
      if (result === "sent") summary.priceRemindersSent += 1;
    } catch (error) {
      console.error(`[sweep] price reminder failed, order ${orderId}:`, telegramErrorText(error));
    }
  }

  // Правило 5: файлы без заказа — через сутки, остальные — через 30 дней. Сбой Storage не роняет обход.
  try {
    const expired = await findExpiredMedia(db, now);
    await removeMedia(db, expired);
    summary.mediaRemoved = expired.length;
  } catch (error) {
    console.error("[sweep] media cleanup failed:", telegramErrorText(error));
  }

  return summary;
}
