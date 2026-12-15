import type { Bot, Context } from "grammy";
import type { NotificationState } from "../notifications/deliver.ts";
import {
  eventOfAction,
  eventOfStatus,
  type OrderAction,
  type OrderActionResult,
  type OrderActor,
  type OrderEvent,
  type OrderView,
} from "../orders/status.ts";
import { answerCallback } from "./callback-answer.ts";
import { displayName } from "./lead-message.ts";
import { parseOrderCallback } from "./order-callback.ts";
import { buildOrderCard } from "./order-messages.ts";
import type { ClientNotifyResult } from "./order-notify.ts";
import { isAdminFromEnv } from "./permissions.ts";
import { telegramErrorText } from "./telegram-errors.ts";

export type OrderCallbackDeps = {
  apply: (orderId: string, action: OrderAction, actor: OrderActor) => Promise<OrderActionResult>;
  loadOrder: (orderId: string) => Promise<OrderView | null>;
  notifyClient: (order: OrderView, event: OrderEvent) => Promise<ClientNotifyResult>;
  loadNotifications: (orderId: string) => Promise<NotificationState[]>;
};

const TEXT = {
  forbidden: "Это действие доступно только администраторам.",
  unknown: "Неизвестное действие.",
  notFound: "Заказ не найден.",
  error: "Не удалось выполнить действие. Попробуйте ещё раз.",
  alreadyHandled: (name: string | null) => (name ? `Заказ уже обработал(а): ${name}.` : "Заказ уже обработан."),
  nothingToRetry: "Клиенту пока нечего сообщать.",
} as const;

const DONE_TEXT: Record<OrderAction, string> = {
  accept: "Заказ принят.",
  decline: "Заказ отклонён.",
  deliver: "Заказ отмечен доставленным.",
  cancel: "Заказ отменён.",
};

const CHANNEL_NAME = { telegram: "сообщение в Telegram", email: "письмо" } as const;

/** Ответ на «Повторить»: что ушло, что уже было, что не удалось. `alert` — если нужно внимание админа. */
export function retryAnswer(result: ClientNotifyResult): { text: string; alert: boolean } {
  const channels = ["telegram", "email"] as const;
  const failed = channels.filter((c) => result[c] === "failed" || result[c] === "exhausted");
  const busy = channels.filter((c) => result[c] === "busy");
  if (failed.length > 0) {
    const hint = failed.includes("telegram") ? " Возможно, клиент заблокировал бота." : "";
    return { text: `Не удалось отправить: ${failed.map((c) => CHANNEL_NAME[c]).join(", ")}.${hint}`, alert: true };
  }
  if (busy.length > 0) return { text: "Уведомление уже отправляется.", alert: false };
  if (channels.some((c) => result[c] === "sent")) return { text: "Уведомление клиенту отправлено.", alert: false };
  if (channels.every((c) => result[c] === "skipped")) {
    return { text: "Клиент не подключён к боту и не указал email.", alert: true };
  }
  return { text: "Клиент уже получил уведомление.", alert: false };
}

/**
 * Кнопки карточки заказа в служебном боте (ADR-0005 §4, ADR-0006 §7): только админы.
 * Регистрировать до кнопок заявок: те отвечают на все нажатия, которых не обработали раньше.
 */
export function registerOrderCallbacks(bot: Bot, deps: OrderCallbackDeps): void {
  /** Карточка из БД: статус, «кто и когда», дошло ли сообщение клиенту, кнопки по статусу. */
  async function render(ctx: Context, orderId: string, loaded?: OrderView | null): Promise<void> {
    const order = loaded ?? (await deps.loadOrder(orderId));
    if (!order) return;
    const card = buildOrderCard(order, await deps.loadNotifications(orderId));
    try {
      await ctx.editMessageText(card.text, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        reply_markup: card.keyboard,
      });
    } catch (error) {
      // Статус уже сохранён; сбой правки карточки (в т.ч. «message is not modified») не ломает обработку.
      console.error("[telegram] order card edit failed:", telegramErrorText(error));
    }
  }

  async function retry(ctx: Context, orderId: string): Promise<void> {
    const order = await deps.loadOrder(orderId);
    if (!order) return answerCallback(ctx, TEXT.notFound, true);
    const event = eventOfStatus(order.status);
    if (!event) return answerCallback(ctx, TEXT.nothingToRetry, true);

    const answer = retryAnswer(await deps.notifyClient(order, event));
    await answerCallback(ctx, answer.text, answer.alert);
    await render(ctx, orderId, order);
  }

  bot.callbackQuery(/^order:/, async (ctx) => {
    if (!isAdminFromEnv(ctx.from.id)) return answerCallback(ctx, TEXT.forbidden, true);
    const parsed = parseOrderCallback(ctx.callbackQuery.data);
    if (!parsed) return answerCallback(ctx, TEXT.unknown, true);

    try {
      if (parsed.action === "notify") return await retry(ctx, parsed.orderId);

      const { action, orderId } = parsed;
      const result = await deps.apply(orderId, action, { telegramId: ctx.from.id, name: displayName(ctx.from) });
      switch (result.code) {
        case "ok": {
          await answerCallback(ctx, DONE_TEXT[action]);
          const order = await deps.loadOrder(orderId);
          if (order) await deps.notifyClient(order, eventOfAction(action));
          await render(ctx, orderId, order);
          return;
        }
        case "already_handled":
          // Второй админ или повтор: показываем, кто успел, и обновляем устаревшую карточку.
          await answerCallback(ctx, TEXT.alreadyHandled(result.handledByName), true);
          await render(ctx, orderId);
          return;
        case "not_found":
          return answerCallback(ctx, TEXT.notFound, true);
        case "error":
          return answerCallback(ctx, TEXT.error, true);
      }
    } catch (error) {
      console.error("[telegram] order callback failed:", telegramErrorText(error));
      await answerCallback(ctx, TEXT.error, true);
    }
  });
}
