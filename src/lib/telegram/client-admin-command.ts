import { InlineKeyboard, type Bot } from "grammy";
import { isAdminFromEnv } from "./permissions.ts";

export type ClientAdminDeps = {
  /** Адрес страницы админки; `null`, если `APP_URL` не задан. */
  adminUrl: (path: string) => string | null;
};

const TEXT = {
  forbidden: "Команда доступна только администраторам.",
  privateOnly: "Клиенты открываются только в личке с ботом: напишите мне /client туда.",
  title: "Клиенты Skoro: данные, точки, тарифы. Заявки: вопросы с сайта и их статусы.",
  clients: "👥 Клиенты",
  leads: "📋 Заявки",
  newClient: "➕ Новый клиент",
  notConfigured: "Не задан APP_URL.",
} as const;

/**
 * `/client` служебного бота (ADR-0007 §1). Проверка здесь — только чтобы не показывать кнопки:
 * доступ к данным закрывает сервер в каждом Server Action. Кнопку `web_app` Telegram принимает
 * лишь в личке, поэтому в группе — подсказка.
 */
export function registerClientAdminCommand(bot: Bot, deps: ClientAdminDeps): void {
  bot.command("client", async (ctx) => {
    if (!isAdminFromEnv(ctx.from?.id)) {
      await ctx.reply(TEXT.forbidden);
      return;
    }
    if (ctx.chat.type !== "private") {
      await ctx.reply(TEXT.privateOnly);
      return;
    }
    const clients = deps.adminUrl("/tg/admin/clients");
    const newClient = deps.adminUrl("/tg/admin/clients/new");
    const leads = deps.adminUrl("/tg/admin/leads");
    if (!clients || !newClient || !leads) {
      await ctx.reply(TEXT.notConfigured);
      return;
    }
    await ctx.reply(TEXT.title, {
      reply_markup: new InlineKeyboard()
        .webApp(TEXT.clients, clients)
        .webApp(TEXT.leads, leads)
        .row()
        .webApp(TEXT.newClient, newClient),
    });
  });
}
