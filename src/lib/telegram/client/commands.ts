import { InlineKeyboard, type Bot, type Context } from "grammy";
import type { CancelCheck, ClientCancelResult } from "../../orders/client-cancel.ts";
import type { ClientOptionSummary } from "../../orders/options.ts";
import type { PriceDecisionResult } from "../../orders/price.ts";
import type { RecentOrder } from "../../orders/queries.ts";
import type { ClientContact, RedeemResult } from "../contacts.ts";
import { parseInviteStart } from "../invite.ts";
import {
  cancelConfirmKeyboard,
  clientKeyboard,
  formatProfile,
  formatRecentOrders,
  guestKeyboard,
  MENU,
  priceDeclineKeyboard,
  priceOfferKeyboard,
  recentOrdersKeyboard,
  TEXT,
} from "./texts.ts";
import { telegramErrorText } from "../telegram-errors.ts";

const INVITE_PREFIX = "inv_";

export type LinkedNotice = {
  contactName: string;
  clientName: string;
  username?: string;
  firstName: string;
  telegramUserId: number;
};

export type ClientDeps = {
  findContact: (telegramUserId: number) => Promise<ClientContact | null>;
  redeemInvite: (token: string, telegramUserId: number) => Promise<RedeemResult>;
  logout: (telegramUserId: number) => Promise<boolean>;
  notifyLinked: (notice: LinkedNotice) => Promise<void>;
  listOrderOptions: (clientId: string) => Promise<ClientOptionSummary[]>;
  /** Адрес формы опции; `null` — не задан `APP_URL`. */
  orderUrl: (clientOptionId: string) => string | null;
  listRecentOrders: (clientId: string) => Promise<RecentOrder[]>;
  checkCancel: (clientId: string, orderId: string) => Promise<CancelCheck | null>;
  cancelOrder: (clientId: string, orderId: string) => Promise<ClientCancelResult>;
  /** Сообщение и письмо клиенту, правка карточки в группе, упоминание курьера, админам — отказ от цены. */
  afterCancel: (orderId: string) => Promise<void>;
  /** Договорная цена (ADR-0008 §6): `offerAt` — метка цены из кнопки. */
  confirmPrice: (clientId: string, orderId: string, offerAt: number, telegramUserId: number) => Promise<PriceDecisionResult>;
  declinePrice: (clientId: string, orderId: string, offerAt: number, telegramUserId: number) => Promise<PriceDecisionResult>;
  /** Карточка в группу курьерам, письмо клиенту, админам — «цена согласована». */
  afterPriceAgreed: (orderId: string) => Promise<void>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Сбой БД: клиент получает понятный ответ, а не молчание бота. */
async function safely(ctx: Context, handler: () => Promise<unknown>): Promise<void> {
  try {
    await handler();
  } catch (error) {
    console.error("[telegram:client] handler failed:", telegramErrorText(error));
    await ctx.reply(TEXT.unavailable);
  }
}

/**
 * Клиентский бот (ADR-0006 §4, §5). Работает только в личке: сообщения из групп игнорируются,
 * даже если бота туда добавили. Роль определяется на каждое обновление: клиент или гость.
 * Админов этот бот не знает.
 */
export function registerClientCommands(bot: Bot, deps: ClientDeps): void {
  const chat = bot.chatType("private");

  async function replyWithMenu(ctx: Context, telegramUserId: number, text: string): Promise<void> {
    const contact = await deps.findContact(telegramUserId);
    await ctx.reply(text, { reply_markup: contact ? clientKeyboard() : guestKeyboard() });
  }

  async function redeem(ctx: Context, payload: string, from: NonNullable<Context["from"]>): Promise<void> {
    const token = parseInviteStart(payload);
    const result: RedeemResult = token ? await deps.redeemInvite(token, from.id) : { ok: false, code: "invalid" };

    if (!result.ok) {
      if (result.code === "error") throw new Error("invite redeem failed");
      await replyWithMenu(ctx, from.id, TEXT.inviteInvalid);
      return;
    }

    await ctx.reply(TEXT.greeting(result.clientName), { reply_markup: clientKeyboard() });

    // Вход уже состоялся: сбой сообщения в группу его не отменяет.
    try {
      await deps.notifyLinked({
        contactName: result.contactName,
        clientName: result.clientName,
        username: from.username,
        firstName: from.first_name,
        telegramUserId: from.id,
      });
    } catch (error) {
      console.error("[telegram:client] linked notice failed:", telegramErrorText(error));
    }
  }

  chat.command("start", (ctx) =>
    safely(ctx, async () => {
      const payload = ctx.match;
      if (payload.startsWith(INVITE_PREFIX)) return redeem(ctx, payload, ctx.from);

      const contact = await deps.findContact(ctx.from.id);
      if (contact) {
        await ctx.reply(TEXT.greeting(contact.clientName), { reply_markup: clientKeyboard() });
      } else {
        await ctx.reply(TEXT.guestWelcome, { reply_markup: guestKeyboard() });
      }
    }),
  );

  chat.command("logout", (ctx) =>
    safely(ctx, async () => {
      const wasLinked = await deps.logout(ctx.from.id);
      await ctx.reply(wasLinked ? TEXT.logoutDone : TEXT.logoutGuest, { reply_markup: guestKeyboard() });
    }),
  );

  chat.hears(MENU.howToConnect, (ctx) => ctx.reply(TEXT.howToConnect));
  chat.hears([MENU.contactGuest, MENU.contactClient], (ctx) => ctx.reply(TEXT.contact));

  // Форма открывается только inline-кнопкой web_app: у кнопки reply-клавиатуры `initData` пуст,
  // а сам бот открыть Mini App не может — поэтому даже одна опция приходит кнопкой.
  chat.hears(MENU.newOrder, (ctx) =>
    safely(ctx, async () => {
      const contact = await deps.findContact(ctx.from.id);
      if (!contact) {
        await ctx.reply(TEXT.notConnected, { reply_markup: guestKeyboard() });
        return;
      }
      const options = await deps.listOrderOptions(contact.clientId);
      if (options.length === 0) {
        await ctx.reply(TEXT.noOptions);
        return;
      }
      const keyboard = new InlineKeyboard();
      for (const option of options) {
        const url = deps.orderUrl(option.id);
        if (!url) throw new Error("APP_URL is not set");
        keyboard.webApp(option.name, url).row();
      }
      await ctx.reply(TEXT.newOrder, { reply_markup: keyboard });
    }),
  );

  chat.hears(MENU.myOrders, (ctx) =>
    safely(ctx, async () => {
      const contact = await deps.findContact(ctx.from.id);
      if (!contact) {
        await ctx.reply(TEXT.notConnected, { reply_markup: guestKeyboard() });
        return;
      }
      const orders = await deps.listRecentOrders(contact.clientId);
      await ctx.reply(formatRecentOrders(orders), { reply_markup: recentOrdersKeyboard(orders) });
    }),
  );

  chat.hears(MENU.profile, (ctx) =>
    safely(ctx, async () => {
      const contact = await deps.findContact(ctx.from.id);
      if (contact) await ctx.reply(formatProfile(contact));
      else await ctx.reply(TEXT.notConnected, { reply_markup: guestKeyboard() });
    }),
  );

  // Отмена заказа клиентом (ADR-0005 §4): кнопка → подтверждение → правило проверяется заново.
  chat.callbackQuery(/^cc:(ask|yes|no):(.+)$/, async (ctx) => {
    const [, step, orderId] = ctx.match;
    const answer = (text?: string, alert = false) =>
      ctx.answerCallbackQuery(text ? { text, show_alert: alert } : undefined).catch(() => {});
    if (!UUID_RE.test(orderId)) return answer(TEXT.cancelNotFound, true);

    try {
      const contact = await deps.findContact(ctx.from.id);
      if (!contact) return answer(TEXT.notConnected, true);

      if (step === "no") {
        await answer();
        await ctx.editMessageText(TEXT.cancelKept);
        return;
      }

      if (step === "ask") {
        const check = await deps.checkCancel(contact.clientId, orderId);
        if (!check) return answer(TEXT.cancelNotFound, true);
        if (check.rule === "closed") return answer(TEXT.cancelClosed, true);
        if (check.rule !== "ok") return answer(TEXT.cancelManager, true);
        await answer();
        await ctx.reply(TEXT.cancelAsk(check.number), { reply_markup: cancelConfirmKeyboard(orderId) });
        return;
      }

      const result = await deps.cancelOrder(contact.clientId, orderId);
      if (result.code === "not_found") return answer(TEXT.cancelNotFound, true);
      if (result.code === "forbidden") {
        await answer();
        await ctx.editMessageText(result.rule === "closed" ? TEXT.cancelClosed : TEXT.cancelManager);
        return;
      }
      await answer();
      await ctx.editMessageText(TEXT.cancelDone(result.number));
      // Отмена уже записана: сбой уведомлений её не отменяет.
      await deps.afterCancel(orderId).catch((error: unknown) => {
        console.error("[telegram:client] after cancel failed:", error instanceof Error ? error.message : error);
      });
    } catch (error) {
      console.error("[telegram:client] cancel failed:", error instanceof Error ? error.message : error);
      await answer(TEXT.unavailable, true);
    }
  });

  // Договорная цена (ADR-0008 §6): «Подтвердить» / «Отказаться» под сообщением с ценой. Отказ отменяет
  // заказ, поэтому сначала переспрашиваем — кнопками того же сообщения.
  chat.callbackQuery(/^pc:([ynbd]):([^:]+):(\d{1,15})$/, async (ctx) => {
    const [, step, orderId, stampText] = ctx.match;
    const answer = (text?: string, alert = false) =>
      ctx.answerCallbackQuery(text ? { text, show_alert: alert } : undefined).catch(() => {});
    if (!UUID_RE.test(orderId)) return answer(TEXT.cancelNotFound, true);
    const stamp = Number(stampText);

    try {
      const contact = await deps.findContact(ctx.from.id);
      if (!contact) return answer(TEXT.notConnected, true);

      if (step === "n" || step === "b") {
        await answer();
        const keyboard = step === "n" ? priceDeclineKeyboard(orderId, stamp) : priceOfferKeyboard(orderId, stamp);
        await ctx.editMessageReplyMarkup({ reply_markup: keyboard });
        return;
      }

      const decide = step === "y" ? deps.confirmPrice : deps.declinePrice;
      const result = await decide(contact.clientId, orderId, stamp, ctx.from.id);
      switch (result.code) {
        case "not_found":
          return answer(TEXT.cancelNotFound, true);
        case "stale":
          await answer(TEXT.priceStale, true);
          await ctx.editMessageText(TEXT.priceStale);
          return;
        case "closed":
          await answer(TEXT.priceClosed, true);
          await ctx.editMessageText(TEXT.priceClosed);
          return;
        case "already_agreed":
          await answer(TEXT.priceAlreadyAgreed(result.number), true);
          if (result.price !== null) await ctx.editMessageText(TEXT.priceAgreed(result.number, result.price));
          return;
        case "ok":
          break;
      }

      await answer();
      if (step === "y") {
        await ctx.editMessageText(TEXT.priceAgreed(result.number, result.price));
        // Цена уже согласована: сбой карточки дошлёт обход, остальное только логируется.
        await deps.afterPriceAgreed(orderId).catch((error: unknown) => {
          console.error("[telegram:client] after price agreed failed:", error instanceof Error ? error.message : error);
        });
        return;
      }
      await ctx.editMessageText(TEXT.priceDeclined(result.number));
      await deps.afterCancel(orderId).catch((error: unknown) => {
        console.error("[telegram:client] after price declined failed:", error instanceof Error ? error.message : error);
      });
    } catch (error) {
      console.error("[telegram:client] price decision failed:", error instanceof Error ? error.message : error);
      await answer(TEXT.unavailable, true);
    }
  });

  chat.on("message", (ctx) => safely(ctx, () => replyWithMenu(ctx, ctx.from.id, TEXT.chooseFromMenu)));
}
