import type { Bot } from "grammy";
import type { PendingDecline } from "../orders/declines.ts";
import type { NotificationState, DeliveryResult } from "../notifications/deliver.ts";
import type { OrderView } from "../orders/status.ts";
import type { DeclineReport } from "./order-admin.ts";
import { renderOrderCard } from "./order-callbacks.ts";
import { telegramErrorText } from "./telegram-errors.ts";

export type DeclineReplyDeps = {
  findDecline: (chatId: number, messageId: number) => Promise<PendingDecline | null>;
  saveReason: (declineId: string, reason: string) => Promise<boolean>;
  loadOrder: (orderId: string) => Promise<OrderView | null>;
  loadNotifications: (orderId: string) => Promise<NotificationState[]>;
  reportDecline: (report: DeclineReport) => Promise<DeliveryResult>;
  reportLateReason: (report: DeclineReport & { reason: string }) => Promise<DeliveryResult>;
};

const TEXT = {
  thanks: "Спасибо, причина передана менеджеру.",
} as const;

/**
 * Причина отказа — ответ курьера на сообщение бота «напишите причину…» (ADR-0006 §7). В режиме
 * приватности бот получает ответы на свои сообщения. Чужие ответы и повторная причина пропускаются.
 */
export function registerDeclineReplies(bot: Bot, deps: DeclineReplyDeps): void {
  bot.on("message:text", async (ctx, next) => {
    const replyTo = ctx.message.reply_to_message;
    if (!replyTo || replyTo.from?.id !== ctx.me.id || ctx.chat.type === "private") return next();

    try {
      const decline = await deps.findDecline(ctx.chat.id, replyTo.message_id);
      if (!decline) return next();
      if (decline.courierTgId !== ctx.from.id || decline.reason !== null) return;

      const reason = ctx.message.text.trim();
      if (!reason) return;
      if (!(await deps.saveReason(decline.id, reason))) return;

      const order = await deps.loadOrder(decline.orderId);
      const report: DeclineReport & { reason: string } = {
        orderId: decline.orderId,
        orderNumber: order?.number ?? null,
        optionName: order?.optionName ?? "Заказ",
        clientName: order?.clientName ?? "—",
        courierTgId: decline.courierTgId,
        courierName: decline.courierName,
        reason,
      };
      // Если обход уже сообщил «причина не указана», причина уходит отдельным коротким сообщением.
      if ((await deps.reportDecline(report)) === "already_sent") await deps.reportLateReason(report);

      await ctx.reply(TEXT.thanks, { reply_parameters: { message_id: ctx.message.message_id } });
      if (order?.tgChatId && order.tgMessageId) {
        await renderOrderCard(
          ctx.api,
          { chatId: order.tgChatId, messageId: order.tgMessageId },
          order,
          await deps.loadNotifications(order.id),
        );
      }
    } catch (error) {
      console.error("[telegram] decline reason failed:", telegramErrorText(error));
    }
  });
}
