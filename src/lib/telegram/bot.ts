import "server-only";

import { Bot } from "grammy";
import { listNotifications } from "../notifications/deliver.ts";
import { findDeclineByPrompt, recordDecline, saveDeclinePrompt, saveDeclineReason } from "../orders/declines.ts";
import { applyOrderAction, loadOrderView } from "../orders/status.ts";
import { createAdminClient } from "../supabase/admin.ts";
import { TELEGRAM_CLIENT_OPTIONS } from "./api-config.ts";
import { buildAppUrl } from "./app-url.ts";
import { registerClientAdminCommand } from "./client-admin-command.ts";
import { registerCommands } from "./commands.ts";
import { registerDeclineReplies } from "./decline-replies.ts";
import { createInvite, listInviteContacts, unlinkContact } from "./contacts.ts";
import { registerInviteHandlers } from "./invite-handlers.ts";
import { registerLeadCallbacks } from "./lead-callbacks.ts";
import { reportDecline, reportEscalationAccepted, reportLateReason } from "./order-admin.ts";
import { registerOrderCallbacks } from "./order-callbacks.ts";
import { notifyClientAboutOrder } from "./order-notify.ts";
import { telegramErrorText } from "./telegram-errors.ts";
import { registerUserTracking, touchTelegramUser } from "./telegram-users.ts";

/**
 * Серверless: экземпляр создаётся на каждый вызов (route handler) или один раз
 * при старте polling (bot:dev) — состояние бота не хранится между запросами.
 */
export function createBot(): Bot {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new Error("TELEGRAM_BOT_TOKEN is not set");
  }

  const bot = new Bot(token, { client: TELEGRAM_CLIENT_OPTIONS });
  registerUserTracking(bot, (user) => touchTelegramUser(createAdminClient(), user));
  registerCommands(bot);
  registerClientAdminCommand(bot, {
    adminUrl: (path) => {
      const appUrl = process.env.APP_URL;
      return appUrl ? buildAppUrl(appUrl, path) : null;
    },
  });
  // До кнопок заявок: те отвечают на все нажатия, которых не обработали раньше.
  registerInviteHandlers(bot, {
    listContacts: () => listInviteContacts(createAdminClient()),
    createInvite: (contactId) => createInvite(createAdminClient(), contactId, new Date()),
    unlink: (contactId) => unlinkContact(createAdminClient(), contactId),
    clientBotUsername: () => process.env.TELEGRAM_CLIENT_BOT_USERNAME,
  });
  registerOrderCallbacks(bot, {
    apply: (orderId, action, actor, onlyAcceptedBy) =>
      applyOrderAction(createAdminClient(), { orderId, action, actor, now: new Date(), onlyAcceptedBy }),
    loadOrder: (orderId) => loadOrderView(createAdminClient(), orderId),
    notifyClient: (order, event) => notifyClientAboutOrder(createAdminClient(), order, event),
    loadNotifications: (orderId) => listNotifications(createAdminClient(), "order", orderId),
    decline: (orderId, courier) => recordDecline(createAdminClient(), orderId, courier),
    saveDeclinePrompt: (orderId, courierTgId, prompt) => saveDeclinePrompt(createAdminClient(), orderId, courierTgId, prompt),
    reportEscalationAccepted: (order) => reportEscalationAccepted(createAdminClient(), order),
  });
  registerDeclineReplies(bot, {
    findDecline: (chatId, messageId) => findDeclineByPrompt(createAdminClient(), chatId, messageId),
    saveReason: (declineId, reason) => saveDeclineReason(createAdminClient(), declineId, reason, new Date()),
    loadOrder: (orderId) => loadOrderView(createAdminClient(), orderId),
    loadNotifications: (orderId) => listNotifications(createAdminClient(), "order", orderId),
    reportDecline: (report) => reportDecline(createAdminClient(), report),
    reportLateReason: (report) => reportLateReason(createAdminClient(), report),
  });
  registerLeadCallbacks(bot);

  // Без обработчика grammY при ошибке в хендлере останавливает polling, и бот «молчит».
  bot.catch((err) => {
    const error = err.error;
    console.error(`[telegram] update ${err.ctx.update.update_id} failed:`, telegramErrorText(error));
  });
  return bot;
}
