import { Bot } from "grammy";
import type { Update, UserFromGetMe } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import type { ClientContact } from "../contacts";
import { registerClientCommands, type ClientDeps } from "./commands";
import { MENU, TEXT } from "./texts";

const USER = 42;
const TOKEN = "a".repeat(32);
const CONTACT: ClientContact = {
  id: "contact-1",
  name: "Анна",
  phone: "+420777123456",
  email: "a@example.test",
  clientId: "client-1",
  clientName: "Клиент А",
  paymentMethod: "invoice",
};

type Sent = { method: string; payload: Record<string, unknown> };

function setup(overrides: Partial<ClientDeps> = {}) {
  const deps: ClientDeps = {
    findContact: vi.fn(async () => null),
    redeemInvite: vi.fn(async () => ({ ok: true as const, contactName: "Анна", clientName: "Клиент А" })),
    logout: vi.fn(async () => true),
    notifyLinked: vi.fn(async () => {}),
    listOrderOptions: vi.fn(async () => [{ id: "option-1", name: "Доставка по городу" }]),
    orderUrl: (id: string) => `https://example.test/tg/order/${id}`,
    listRecentOrders: vi.fn(async () => []),
    checkCancel: vi.fn(async () => ({ number: 12, rule: "ok" as const, beforeAgreement: false })),
    cancelOrder: vi.fn(async () => ({ code: "ok" as const, number: 12 })),
    afterCancel: vi.fn(async () => {}),
    confirmPrice: vi.fn(async () => ({ code: "ok" as const, number: 30, price: 450 })),
    declinePrice: vi.fn(async () => ({ code: "ok" as const, number: 30, price: 450 })),
    afterPriceAgreed: vi.fn(async () => {}),
    ...overrides,
  };
  const bot = new Bot("1:test", {
    botInfo: { id: 1, is_bot: true, first_name: "Skoro", username: "skoro_test_bot" } as UserFromGetMe,
  });
  const sent: Sent[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: {} as never };
  });
  registerClientCommands(bot, deps);
  return { bot, deps, sent };
}

function message(text: string, chat: object = { id: USER, type: "private", first_name: "Test" }): Update {
  const command = /^\/\w+/.exec(text)?.[0];
  return {
    update_id: 1,
    message: {
      message_id: 1,
      date: 0,
      chat,
      from: { id: USER, is_bot: false, first_name: "Анна", username: "anna" },
      text,
      ...(command ? { entities: [{ type: "bot_command", offset: 0, length: command.length }] } : {}),
    },
  } as Update;
}

const textsOf = (sent: Sent[]) => sent.filter((s) => s.method === "sendMessage").map((s) => s.payload.text);

function buttonsOf(sent: Sent[]): string[] {
  const markup = sent.at(-1)?.payload.reply_markup as { keyboard: { text: string }[][] };
  return markup.keyboard.flat().map((button) => button.text);
}

const asClient = { findContact: vi.fn(async () => CONTACT) };

describe("/start without an invite", () => {
  it("shows a guest only how to connect and how to contact us", async () => {
    const { bot, sent } = setup();
    await bot.handleUpdate(message("/start"));
    expect(textsOf(sent)).toEqual([TEXT.guestWelcome]);
    expect(buttonsOf(sent)).toEqual([MENU.howToConnect, MENU.contactGuest]);
  });

  it("greets a linked client with the full menu", async () => {
    const { bot, sent } = setup(asClient);
    await bot.handleUpdate(message("/start"));
    expect(textsOf(sent)).toEqual(["Здравствуйте, Клиент А"]);
    expect(buttonsOf(sent)).toEqual([MENU.newOrder, MENU.myOrders, MENU.profile, MENU.contactClient]);
  });

  it("treats a parameter that is not an invite as a plain start", async () => {
    const { bot, sent, deps } = setup();
    await bot.handleUpdate(message("/start hello"));
    expect(deps.redeemInvite).not.toHaveBeenCalled();
    expect(textsOf(sent)).toEqual([TEXT.guestWelcome]);
  });
});

describe("/start with an invite", () => {
  it("links the account, greets by client name and tells the group", async () => {
    const { bot, sent, deps } = setup();
    await bot.handleUpdate(message(`/start inv_${TOKEN}`));

    expect(deps.redeemInvite).toHaveBeenCalledWith(TOKEN, USER);
    expect(textsOf(sent)).toEqual(["Здравствуйте, Клиент А"]);
    expect(buttonsOf(sent)).toContain(MENU.newOrder);
    expect(deps.notifyLinked).toHaveBeenCalledWith({
      contactName: "Анна",
      clientName: "Клиент А",
      username: "anna",
      firstName: "Анна",
      telegramUserId: USER,
    });
  });

  it("refuses an invalid link and keeps the guest menu", async () => {
    const { bot, sent, deps } = setup({ redeemInvite: async () => ({ ok: false, code: "invalid" }) });
    await bot.handleUpdate(message(`/start inv_${TOKEN}`));
    expect(textsOf(sent)).toEqual([TEXT.inviteInvalid]);
    expect(buttonsOf(sent)).toEqual([MENU.howToConnect, MENU.contactGuest]);
    expect(deps.notifyLinked).not.toHaveBeenCalled();
  });

  it("refuses a malformed token without asking the database", async () => {
    const { bot, sent, deps } = setup();
    await bot.handleUpdate(message("/start inv_abc"));
    expect(deps.redeemInvite).not.toHaveBeenCalled();
    expect(textsOf(sent)).toEqual([TEXT.inviteInvalid]);
  });

  it("keeps the client menu when a linked client opens a used link", async () => {
    const { bot, sent } = setup({ ...asClient, redeemInvite: async () => ({ ok: false, code: "invalid" }) });
    await bot.handleUpdate(message(`/start inv_${TOKEN}`));
    expect(textsOf(sent)).toEqual([TEXT.inviteInvalid]);
    expect(buttonsOf(sent)).toContain(MENU.newOrder);
  });

  it("does not call a database failure a bad link", async () => {
    const { bot, sent } = setup({ redeemInvite: async () => ({ ok: false, code: "error" }) });
    await bot.handleUpdate(message(`/start inv_${TOKEN}`));
    expect(textsOf(sent)).toEqual([TEXT.unavailable]);
  });

  it("still lets the client in when the group notice fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { bot, sent } = setup({ notifyLinked: async () => Promise.reject(new Error("telegram down")) });
    await bot.handleUpdate(message(`/start inv_${TOKEN}`));
    expect(textsOf(sent)).toEqual(["Здравствуйте, Клиент А"]);
    error.mockRestore();
  });
});

describe("/logout", () => {
  it("unlinks and switches to the guest menu", async () => {
    const { bot, sent, deps } = setup(asClient);
    await bot.handleUpdate(message("/logout"));
    expect(deps.logout).toHaveBeenCalledWith(USER);
    expect(textsOf(sent)).toEqual([TEXT.logoutDone]);
    expect(buttonsOf(sent)).toEqual([MENU.howToConnect, MENU.contactGuest]);
  });

  it("says so when the account was not linked", async () => {
    const { bot, sent } = setup({ logout: async () => false });
    await bot.handleUpdate(message("/logout"));
    expect(textsOf(sent)).toEqual([TEXT.logoutGuest]);
  });
});

describe("menu", () => {
  it("answers the guest buttons", async () => {
    const { bot, sent } = setup();
    await bot.handleUpdate(message(MENU.howToConnect));
    await bot.handleUpdate(message(MENU.contactGuest));
    expect(textsOf(sent)).toEqual([TEXT.howToConnect, TEXT.contact]);
  });

  it("shows a client the profile", async () => {
    const { bot, sent } = setup(asClient);
    await bot.handleUpdate(message(MENU.profile));
    const [profile] = textsOf(sent);
    expect(profile).toContain("Клиент: Клиент А");
    expect(profile).toContain("Контакт: Анна");
    expect(profile).toContain("Оплата: по счёту");
    expect(profile).toContain("/logout");
  });

  it("lists the latest orders of the client", async () => {
    const { bot, sent, deps } = setup({
      ...asClient,
      listRecentOrders: vi.fn(async () => [
        { id: "o12", number: 12, optionName: "Доставка по городу", scheduledFor: "2026-07-15T10:05:00Z", status: "in_progress", price: 220, slotSlug: "slot_3h", priceState: "fixed" as const, priceOffered: null },
        { id: "o11", number: 11, optionName: null, scheduledFor: null, status: "new", price: null, slotSlug: "express", priceState: "fixed" as const, priceOffered: null },
      ]),
    });
    await bot.handleUpdate(message(MENU.myOrders));

    expect(deps.listRecentOrders).toHaveBeenCalledWith("client-1");
    const [text] = textsOf(sent) as string[];
    expect(text).toContain("№12 · Доставка по городу");
    expect(text).toContain("Когда: 15.07.2026, 12:05");
    expect(text).toContain("Статус: Принят");
    expect(text).toContain("Цена: 220 Kč");
    expect(text).toContain("№11 · Заказ");
    expect(text).toContain("Когда: как можно скорее");
    expect(text).toContain("Статус: Ожидает подтверждения");
  });

  it("says so when there are no orders yet", async () => {
    const { bot, sent } = setup(asClient);
    await bot.handleUpdate(message(MENU.myOrders));
    expect(textsOf(sent)).toEqual([TEXT.noOrders]);
  });

  it.each([MENU.newOrder, MENU.myOrders, MENU.profile])("does not let a guest use %s", async (button) => {
    const { bot, sent } = setup();
    await bot.handleUpdate(message(button));
    expect(textsOf(sent)).toEqual([TEXT.notConnected]);
    expect(buttonsOf(sent)).toEqual([MENU.howToConnect, MENU.contactGuest]);
  });

  it("points to the menu on anything else", async () => {
    const { bot, sent } = setup();
    await bot.handleUpdate(message("привет"));
    await bot.handleUpdate(message("/unknown"));
    expect(textsOf(sent)).toEqual([TEXT.chooseFromMenu, TEXT.chooseFromMenu]);
  });
});

describe("new order", () => {
  type WebAppButton = { text: string; web_app?: { url: string } };
  const inlineButtonsOf = (sent: Sent[]) =>
    (sent.at(-1)?.payload.reply_markup as { inline_keyboard: WebAppButton[][] }).inline_keyboard.flat();

  it("offers each option of the client as a Mini App button", async () => {
    const { bot, sent, deps } = setup({
      ...asClient,
      listOrderOptions: vi.fn(async () => [
        { id: "option-1", name: "Доставка по городу" },
        { id: "option-2", name: "Документы" },
      ]),
    });
    await bot.handleUpdate(message(MENU.newOrder));

    expect(deps.listOrderOptions).toHaveBeenCalledWith("client-1");
    expect(textsOf(sent)).toEqual([TEXT.newOrder]);
    expect(inlineButtonsOf(sent)).toEqual([
      { text: "Доставка по городу", web_app: { url: "https://example.test/tg/order/option-1" } },
      { text: "Документы", web_app: { url: "https://example.test/tg/order/option-2" } },
    ]);
  });

  it("sends a button even for a single option", async () => {
    const { bot, sent } = setup(asClient);
    await bot.handleUpdate(message(MENU.newOrder));
    expect(inlineButtonsOf(sent)).toHaveLength(1);
  });

  it("says so when the client has no options", async () => {
    const { bot, sent } = setup({ ...asClient, listOrderOptions: vi.fn(async () => []) });
    await bot.handleUpdate(message(MENU.newOrder));
    expect(textsOf(sent)).toEqual([TEXT.noOptions]);
  });

  it("does not offer options to a guest", async () => {
    const { bot, sent, deps } = setup();
    await bot.handleUpdate(message(MENU.newOrder));
    expect(deps.listOrderOptions).not.toHaveBeenCalled();
    expect(textsOf(sent)).toEqual([TEXT.notConnected]);
  });

  it("answers instead of sending broken buttons when APP_URL is missing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { bot, sent } = setup({ ...asClient, orderUrl: () => null });
    await bot.handleUpdate(message(MENU.newOrder));
    expect(textsOf(sent)).toEqual([TEXT.unavailable]);
    error.mockRestore();
  });
});

describe("client cancellation", () => {
  const ORDER_ID = "33333333-3333-4333-8333-333333333333";
  const inFuture = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

  function press(data: string): Update {
    return {
      update_id: 2,
      callback_query: {
        id: "1",
        from: { id: USER, is_bot: false, first_name: "Анна" },
        chat_instance: "1",
        data,
        message: { message_id: 9, date: 0, chat: { id: USER, type: "private", first_name: "Анна" } },
      },
    } as Update;
  }
  const answerOf = (sent: Sent[]) => sent.find((s) => s.method === "answerCallbackQuery")?.payload;
  const editOf = (sent: Sent[]) => sent.find((s) => s.method === "editMessageText")?.payload;

  it("offers a cancel button only for orders the client may cancel", async () => {
    const { bot, sent } = setup({
      ...asClient,
      listRecentOrders: vi.fn(async () => [
        { id: ORDER_ID, number: 21, optionName: null, scheduledFor: inFuture(120), status: "new", price: 150, slotSlug: "slot_day", priceState: "fixed" as const, priceOffered: null },
        { id: "o22", number: 22, optionName: null, scheduledFor: null, status: "new", price: 240, slotSlug: "express", priceState: "fixed" as const, priceOffered: null },
        { id: "o23", number: 23, optionName: null, scheduledFor: inFuture(30), status: "in_progress", price: 180, slotSlug: "slot_3h", priceState: "fixed" as const, priceOffered: null },
      ]),
    });
    await bot.handleUpdate(message(MENU.myOrders));

    const reply = sent.find((s) => s.method === "sendMessage")?.payload;
    const buttons = (reply?.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard.flat();
    expect(buttons).toEqual([{ text: "❌ Отменить №21", callback_data: `cc:ask:${ORDER_ID}` }]);
    expect((reply?.text as string).match(/только через менеджера/g)).toHaveLength(2);
  });

  it("asks for confirmation first", async () => {
    const { bot, sent, deps } = setup(asClient);
    await bot.handleUpdate(press(`cc:ask:${ORDER_ID}`));
    expect(deps.checkCancel).toHaveBeenCalledWith("client-1", ORDER_ID);
    expect(deps.cancelOrder).not.toHaveBeenCalled();
    const ask = sent.find((s) => s.method === "sendMessage")?.payload;
    expect(ask?.text).toBe("Отменить заказ №12?");
    const [yes, no] = (ask?.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard.flat();
    expect([yes.callback_data, no.callback_data]).toEqual([`cc:yes:${ORDER_ID}`, `cc:no:${ORDER_ID}`]);
  });

  it.each([
    ["express", TEXT.cancelManager],
    ["too_late", TEXT.cancelManager],
    ["closed", TEXT.cancelClosed],
  ] as const)("refuses to ask when the order is %s", async (rule, text) => {
    const { bot, sent } = setup({ ...asClient, checkCancel: vi.fn(async () => ({ number: 12, rule, beforeAgreement: false })) });
    await bot.handleUpdate(press(`cc:ask:${ORDER_ID}`));
    expect(answerOf(sent)).toMatchObject({ text, show_alert: true });
    expect(sent.some((s) => s.method === "sendMessage")).toBe(false);
  });

  it("cancels on yes, then notifies", async () => {
    const { bot, sent, deps } = setup(asClient);
    await bot.handleUpdate(press(`cc:yes:${ORDER_ID}`));
    expect(deps.cancelOrder).toHaveBeenCalledWith("client-1", ORDER_ID);
    expect(editOf(sent)?.text).toBe("Заказ №12 отменён.");
    expect(deps.afterCancel).toHaveBeenCalledWith(ORDER_ID);
  });

  it("re-checks the rule on yes", async () => {
    const { bot, sent, deps } = setup({ ...asClient, cancelOrder: vi.fn(async () => ({ code: "forbidden" as const, rule: "too_late" as const })) });
    await bot.handleUpdate(press(`cc:yes:${ORDER_ID}`));
    expect(editOf(sent)?.text).toBe(TEXT.cancelManager);
    expect(deps.afterCancel).not.toHaveBeenCalled();
  });

  it("keeps the order on no", async () => {
    const { bot, sent, deps } = setup(asClient);
    await bot.handleUpdate(press(`cc:no:${ORDER_ID}`));
    expect(editOf(sent)?.text).toBe(TEXT.cancelKept);
    expect(deps.cancelOrder).not.toHaveBeenCalled();
  });

  it("refuses a guest and a damaged id", async () => {
    const guest = setup();
    await guest.bot.handleUpdate(press(`cc:yes:${ORDER_ID}`));
    expect(guest.deps.cancelOrder).not.toHaveBeenCalled();
    const damaged = setup(asClient);
    await damaged.bot.handleUpdate(press("cc:yes:abc"));
    expect(damaged.deps.cancelOrder).not.toHaveBeenCalled();
  });

  it("keeps the cancellation when notifying fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { bot, sent } = setup({ ...asClient, afterCancel: vi.fn(async () => Promise.reject(new Error("telegram down"))) });
    await bot.handleUpdate(press(`cc:yes:${ORDER_ID}`));
    expect(editOf(sent)?.text).toBe("Заказ №12 отменён.");
    error.mockRestore();
  });
});

describe("price buttons (ADR-0008 §6)", () => {
  const ORDER = "44444444-4444-4444-8444-444444444444";
  const STAMP = 1798372800123;
  function press(data: string): Update {
    return {
      update_id: 3,
      callback_query: {
        id: "1",
        from: { id: USER, is_bot: false, first_name: "Анна" },
        chat_instance: "1",
        data,
        message: { message_id: 9, date: 0, chat: { id: USER, type: "private", first_name: "Анна" } },
      },
    } as Update;
  }
  const call = (sent: Sent[], method: string) => sent.find((s) => s.method === method)?.payload;
  const buttons = (payload: Record<string, unknown> | undefined) =>
    (payload?.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard.flat();

  it("fits the button data into 64 bytes", () => {
    expect(new TextEncoder().encode(`pc:d:${ORDER}:${STAMP}`).length).toBeLessThanOrEqual(64);
  });

  it("confirms the price of this offer, then hands the order to the couriers", async () => {
    const { bot, sent, deps } = setup(asClient);
    await bot.handleUpdate(press(`pc:y:${ORDER}:${STAMP}`));
    expect(deps.confirmPrice).toHaveBeenCalledWith("client-1", ORDER, STAMP, USER);
    expect(call(sent, "editMessageText")?.text).toBe("✅ Цена 450 Kč подтверждена. Заказ №30 передан курьерам.");
    expect(deps.afterPriceAgreed).toHaveBeenCalledWith(ORDER);
  });

  it("asks before declining and can go back", async () => {
    const ask = setup(asClient);
    await ask.bot.handleUpdate(press(`pc:n:${ORDER}:${STAMP}`));
    expect(ask.deps.declinePrice).not.toHaveBeenCalled();
    expect(buttons(call(ask.sent, "editMessageReplyMarkup"))).toEqual([
      { text: TEXT.priceDeclineYes, callback_data: `pc:d:${ORDER}:${STAMP}` },
      { text: TEXT.priceDeclineBack, callback_data: `pc:b:${ORDER}:${STAMP}` },
    ]);

    const back = setup(asClient);
    await back.bot.handleUpdate(press(`pc:b:${ORDER}:${STAMP}`));
    expect(buttons(call(back.sent, "editMessageReplyMarkup"))).toEqual([
      { text: TEXT.priceConfirm, callback_data: `pc:y:${ORDER}:${STAMP}` },
      { text: TEXT.priceDecline, callback_data: `pc:n:${ORDER}:${STAMP}` },
    ]);
  });

  it("declines: the order is cancelled and everyone is told", async () => {
    const { bot, sent, deps } = setup(asClient);
    await bot.handleUpdate(press(`pc:d:${ORDER}:${STAMP}`));
    expect(deps.declinePrice).toHaveBeenCalledWith("client-1", ORDER, STAMP, USER);
    expect(call(sent, "editMessageText")?.text).toBe("Вы отказались от цены. Заказ №30 отменён.");
    expect(deps.afterCancel).toHaveBeenCalledWith(ORDER);
    expect(deps.afterPriceAgreed).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: "stale" as const, number: 30 }, TEXT.priceStale, TEXT.priceStale],
    [{ code: "closed" as const, number: 30 }, TEXT.priceClosed, TEXT.priceClosed],
    [{ code: "already_agreed" as const, number: 30, price: 450 }, "Цена заказа №30 уже подтверждена.", "✅ Цена 450 Kč подтверждена. Заказ №30 передан курьерам."],
  ])("answers an old or repeated press: %o", async (result, alert, edited) => {
    const { bot, sent, deps } = setup({ ...asClient, confirmPrice: vi.fn(async () => result) });
    await bot.handleUpdate(press(`pc:y:${ORDER}:${STAMP}`));
    expect(call(sent, "answerCallbackQuery")).toMatchObject({ text: alert, show_alert: true });
    expect(call(sent, "editMessageText")?.text).toBe(edited);
    expect(deps.afterPriceAgreed).not.toHaveBeenCalled();
  });

  it("refuses a guest, another company's order and damaged data", async () => {
    const guest = setup();
    await guest.bot.handleUpdate(press(`pc:y:${ORDER}:${STAMP}`));
    expect(guest.deps.confirmPrice).not.toHaveBeenCalled();
    expect(call(guest.sent, "answerCallbackQuery")).toMatchObject({ text: TEXT.notConnected });

    const foreign = setup({ ...asClient, confirmPrice: vi.fn(async () => ({ code: "not_found" as const })) });
    await foreign.bot.handleUpdate(press(`pc:y:${ORDER}:${STAMP}`));
    expect(call(foreign.sent, "editMessageText")).toBeUndefined();

    const damaged = setup(asClient);
    await damaged.bot.handleUpdate(press(`pc:y:abc:${STAMP}`));
    await damaged.bot.handleUpdate(press(`pc:y:${ORDER}:x`));
    expect(damaged.deps.confirmPrice).not.toHaveBeenCalled();
  });

  it("keeps the agreed price when the card fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { bot, sent } = setup({ ...asClient, afterPriceAgreed: vi.fn(async () => Promise.reject(new Error("telegram down"))) });
    await bot.handleUpdate(press(`pc:y:${ORDER}:${STAMP}`));
    expect(call(sent, "editMessageText")?.text).toContain("подтверждена");
    error.mockRestore();
  });
});

describe("failures and groups", () => {
  it("answers instead of staying silent when the database fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { bot, sent } = setup({ findContact: async () => Promise.reject(new Error("db down")) });
    await bot.handleUpdate(message("/start"));
    await bot.handleUpdate(message(MENU.profile));
    expect(textsOf(sent)).toEqual([TEXT.unavailable, TEXT.unavailable]);
    error.mockRestore();
  });

  it.each(["/start", `/start inv_${TOKEN}`, "/logout", MENU.profile, "привет"])("stays silent in a group: %s", async (text) => {
    const { bot, sent, deps } = setup();
    await bot.handleUpdate(message(text, { id: -100, type: "supergroup", title: "Группа" }));
    expect(sent).toEqual([]);
    expect(deps.redeemInvite).not.toHaveBeenCalled();
    expect(deps.logout).not.toHaveBeenCalled();
  });
});
