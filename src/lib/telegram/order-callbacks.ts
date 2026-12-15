import type { Api, Bot, Context } from "grammy";
import { escapeHtml } from "../html.ts";
import type { DeclineResult } from "../orders/declines.ts";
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
import { staffRoleFromEnv, type StaffRole } from "./permissions.ts";
import { telegramErrorText } from "./telegram-errors.ts";

export type OrderCallbackDeps = {
  apply: (orderId: string, action: OrderAction, actor: OrderActor, onlyAcceptedBy?: number) => Promise<OrderActionResult>;
  loadOrder: (orderId: string) => Promise<OrderView | null>;
  notifyClient: (order: OrderView, event: OrderEvent) => Promise<ClientNotifyResult>;
  loadNotifications: (orderId: string) => Promise<NotificationState[]>;
  decline: (orderId: string, courier: OrderActor) => Promise<DeclineResult>;
  saveDeclinePrompt: (orderId: string, courierTgId: number, prompt: { chatId: number; messageId: number }) => Promise<void>;
  /** Заказ, переданный менеджеру, всё же приняли — сообщить в чат админов. */
  reportEscalationAccepted: (order: OrderView) => Promise<unknown>;
};

const TEXT = {
  forbidden: "Недостаточно прав.",
  adminOnly: "Это может только админ.",
  deliverForbidden: "Отметить доставку может только принявший курьер или админ.",
  unknown: "Неизвестное действие.",
  notFound: "Заказ не найден.",
  error: "Не удалось выполнить действие. Попробуйте ещё раз.",
  alreadyAccepted: (name: string | null) => (name ? `Заказ уже принял(а): ${name}.` : "Заказ уже принят."),
  alreadyHandled: (name: string | null) => (name ? `Заказ уже обработал(а): ${name}.` : "Заказ уже обработан."),
  nothingToRetry: "Клиенту пока нечего сообщать.",
  refused: "Отказ записан. Напишите причину ответом на сообщение бота.",
  alreadyRefused: "Вы уже отказались от этого заказа.",
  refuseClosed: "Заказ уже не новый — отказываться не от чего.",
  reasonPrompt: (mention: string, number: number | null) =>
    `${mention}, напишите причину отказа от заказа №${number ?? "—"} ответом на это сообщение.`,
} as const;

const DONE_TEXT: Record<OrderAction, string> = {
  accept: "Заказ принят.",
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

/** Упоминание в группе: по username, иначе ссылкой на пользователя — так `force_reply` с `selective` его найдёт. */
export function mentionOf(user: { id: number; username?: string; first_name: string; last_name?: string }): string {
  if (user.username) return `@${escapeHtml(user.username)}`;
  return `<a href="tg://user?id=${user.id}">${escapeHtml(displayName(user))}</a>`;
}

/** Карточка из БД: статус, «кто и когда», отказы, дошло ли уведомление клиенту, кнопки по статусу. */
export async function renderOrderCard(
  api: Api,
  target: { chatId: number; messageId: number },
  order: OrderView,
  notifications: NotificationState[],
): Promise<void> {
  const card = buildOrderCard(order, notifications);
  try {
    await api.editMessageText(target.chatId, target.messageId, card.text, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: card.keyboard,
    });
  } catch (error) {
    // Действие уже сохранено; сбой правки карточки (в т.ч. «message is not modified») не ломает обработку.
    console.error("[telegram] order card edit failed:", telegramErrorText(error));
  }
}

/** Что может роль (ADR-0005 §4). Курьер не повторяет уведомления и не отменяет. */
function allowed(role: StaffRole, action: string): boolean {
  if (role === "admin") return true;
  return action === "accept" || action === "refuse" || action === "deliver";
}

/**
 * Кнопки карточки заказа в служебном боте (ADR-0005 §4, ADR-0006 §7): админы и курьеры.
 * Регистрировать до кнопок заявок: те отвечают на все нажатия, которых не обработали раньше.
 */
export function registerOrderCallbacks(bot: Bot, deps: OrderCallbackDeps): void {
  async function render(ctx: Context, orderId: string, loaded?: OrderView | null): Promise<void> {
    const order = loaded ?? (await deps.loadOrder(orderId));
    const message = ctx.callbackQuery?.message;
    if (!order || !message) return;
    await renderOrderCard(ctx.api, { chatId: message.chat.id, messageId: message.message_id }, order, await deps.loadNotifications(orderId));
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

  /** Отказ курьера: заказ остаётся `new`, бот просит причину ответом на карточку (без `session()`, P-46). */
  async function refuse(ctx: Context, orderId: string, actor: OrderActor): Promise<void> {
    const result = await deps.decline(orderId, actor);
    switch (result) {
      case "not_found":
        return answerCallback(ctx, TEXT.notFound, true);
      case "error":
        return answerCallback(ctx, TEXT.error, true);
      case "already":
        return answerCallback(ctx, TEXT.alreadyRefused, true);
      case "not_open":
        await answerCallback(ctx, TEXT.refuseClosed, true);
        return render(ctx, orderId);
      case "ok":
        break;
    }

    await answerCallback(ctx, TEXT.refused);
    const order = await deps.loadOrder(orderId);
    const card = ctx.callbackQuery?.message;
    if (card && ctx.from) {
      try {
        const prompt = await ctx.api.sendMessage(card.chat.id, TEXT.reasonPrompt(mentionOf(ctx.from), order?.number ?? null), {
          parse_mode: "HTML",
          reply_parameters: { message_id: card.message_id },
          reply_markup: { force_reply: true, selective: true },
        });
        await deps.saveDeclinePrompt(orderId, actor.telegramId, { chatId: prompt.chat.id, messageId: prompt.message_id });
      } catch (error) {
        // Без запроса причины отказ всё равно дойдёт до админов: обход пришлёт «причина не указана».
        console.error("[telegram] decline prompt failed:", telegramErrorText(error));
      }
    }
    await render(ctx, orderId, order);
  }

  async function transition(ctx: Context, orderId: string, action: OrderAction, role: StaffRole, actor: OrderActor) {
    let onlyAcceptedBy: number | undefined;
    if (action === "deliver" && role === "courier") {
      const order = await deps.loadOrder(orderId);
      if (!order) return answerCallback(ctx, TEXT.notFound, true);
      if (order.status === "in_progress" && order.acceptedByTgId !== actor.telegramId) {
        return answerCallback(ctx, TEXT.deliverForbidden, true);
      }
      onlyAcceptedBy = actor.telegramId;
    }

    const result = await deps.apply(orderId, action, actor, onlyAcceptedBy);
    switch (result.code) {
      case "ok": {
        await answerCallback(ctx, DONE_TEXT[action]);
        const order = await deps.loadOrder(orderId);
        if (order) await deps.notifyClient(order, eventOfAction(action));
        if (order && action === "accept" && order.escalatedAt) {
          await deps.reportEscalationAccepted(order).catch((error: unknown) => {
            console.error("[telegram] escalation accepted report failed:", telegramErrorText(error));
          });
        }
        await render(ctx, orderId, order);
        return;
      }
      case "already_handled": {
        // Второй курьер, повтор или гонка: показываем, кто успел, и обновляем устаревшую карточку.
        const text =
          result.status === "in_progress" && action === "accept"
            ? TEXT.alreadyAccepted(result.acceptedByName)
            : action === "deliver" && result.status === "in_progress"
              ? TEXT.deliverForbidden
              : TEXT.alreadyHandled(result.handledByName);
        await answerCallback(ctx, text, true);
        await render(ctx, orderId);
        return;
      }
      case "not_found":
        return answerCallback(ctx, TEXT.notFound, true);
      case "error":
        return answerCallback(ctx, TEXT.error, true);
    }
  }

  bot.callbackQuery(/^order:/, async (ctx) => {
    const role = staffRoleFromEnv(ctx.from.id);
    if (!role) return answerCallback(ctx, TEXT.forbidden, true);
    const parsed = parseOrderCallback(ctx.callbackQuery.data);
    if (!parsed) return answerCallback(ctx, TEXT.unknown, true);
    if (!allowed(role, parsed.action)) return answerCallback(ctx, TEXT.adminOnly, true);

    const actor: OrderActor = { telegramId: ctx.from.id, name: displayName(ctx.from) };
    try {
      if (parsed.action === "notify") return await retry(ctx, parsed.orderId);
      if (parsed.action === "refuse") return await refuse(ctx, parsed.orderId, actor);
      return await transition(ctx, parsed.orderId, parsed.action, role, actor);
    } catch (error) {
      console.error("[telegram] order callback failed:", telegramErrorText(error));
      await answerCallback(ctx, TEXT.error, true);
    }
  });
}
