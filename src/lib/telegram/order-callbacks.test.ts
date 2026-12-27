import { Bot } from "grammy";
import type { Update, UserFromGetMe } from "grammy/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIXED_PRICE_DEAL } from "../orders/price-state";
import type { OrderView } from "../orders/status";
import { buildOrderCallback } from "./order-callback";
import { registerOrderCallbacks, retryAnswer, type OrderCallbackDeps } from "./order-callbacks";

const ADMIN = 100;
const STRANGER = 200;
const COURIER = 300;
const OTHER_COURIER = 400;
const ORDER_ID = "33333333-3333-4333-8333-333333333333";

const VIEW: OrderView = {
  id: ORDER_ID,
  number: 12,
  optionName: "Доставка по городу",
  clientName: "Клиент А",
  contactName: "Борис",
  contactPhone: null,
  summary: [{ field: "deliveryAddress", label: "Куда", value: "Brno" }],
  slotLabel: "Экспресс",
  total: 220,
  buyoutFee: null,
  buyout: null,
  paymentMethod: "invoice",
  status: "in_progress",
  acceptedAt: "2026-11-05T13:05:00Z",
  deliveredAt: null,
  cancelledAt: null,
  cancelledBy: null,
  handledByName: "Админ",
  contactTelegramId: 42,
  contactEmail: null,
  fromAddress: "Brno, Skladová 1",
  toAddress: "Brno",
  scheduledFor: null,
  acceptedByTgId: COURIER,
  acceptedByName: "Курьер",
  escalatedAt: null,
  tgChatId: -100,
  tgMessageId: 55,
  declines: [],
  priceDeal: FIXED_PRICE_DEAL,
};
const NEW_VIEW: OrderView = { ...VIEW, status: "new", acceptedAt: null, acceptedByTgId: null, acceptedByName: null };

type Sent = { method: string; payload: Record<string, unknown> };

function setup(overrides: Partial<OrderCallbackDeps> = {}) {
  const deps: OrderCallbackDeps = {
    apply: vi.fn(async () => ({ code: "ok" as const })),
    loadOrder: vi.fn(async () => VIEW),
    notifyClient: vi.fn(async () => ({ telegram: "sent" as const, email: "skipped" as const })),
    loadNotifications: vi.fn(async () => [
      { event: "accepted", channel: "telegram", sentAt: "2026-11-05T13:05:01Z", lastError: null },
    ]),
    decline: vi.fn(async () => "ok" as const),
    saveDeclinePrompt: vi.fn(async () => {}),
    reportEscalationAccepted: vi.fn(async () => "sent"),
    ...overrides,
  };
  const bot = new Bot("1:test", {
    botInfo: { id: 1, is_bot: true, first_name: "Skoro", username: "skoro_service_bot" } as UserFromGetMe,
  });
  const sent: Sent[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload: payload as Record<string, unknown> });
    if (method === "sendMessage") return { ok: true, result: { message_id: 77, date: 0, chat: { id: -100, type: "supergroup" } } as never };
    return { ok: true, result: true as never };
  });
  registerOrderCallbacks(bot, deps);
  // Как обработчик кнопок заявок: стоит следом и отвечает на всё остальное.
  const leadHandler = vi.fn();
  bot.on("callback_query:data", leadHandler);
  return { bot, deps, sent, leadHandler };
}

function press(from: number, data: string, username?: string): Update {
  return {
    update_id: 1,
    callback_query: {
      id: "1",
      from: { id: from, is_bot: false, first_name: from === ADMIN ? "Админ" : "Курьер", username },
      chat_instance: "1",
      data,
      message: { message_id: 55, date: 0, chat: { id: -100, type: "supergroup", title: "Заявки" } },
    },
  } as Update;
}

const answerOf = (sent: Sent[]) => sent.find((s) => s.method === "answerCallbackQuery")?.payload;
const editOf = (sent: Sent[]) => sent.find((s) => s.method === "editMessageText")?.payload;
const buttonsOf = (sent: Sent[]) =>
  (editOf(sent)?.reply_markup as { inline_keyboard: { text: string }[][] }).inline_keyboard.flat().map((b) => b.text);

beforeEach(() => {
  vi.stubEnv("TELEGRAM_ADMIN_IDS", String(ADMIN));
  vi.stubEnv("TELEGRAM_COURIER_IDS", `${COURIER},${OTHER_COURIER}`);
});
afterEach(() => vi.unstubAllEnvs());

describe("order buttons", () => {
  it("accept: moves the order, tells the client and rebuilds the card", async () => {
    const { bot, deps, sent } = setup();
    await bot.handleUpdate(press(ADMIN, buildOrderCallback("accept", ORDER_ID)));

    expect(deps.apply).toHaveBeenCalledWith(ORDER_ID, "accept", { telegramId: ADMIN, name: "Админ" }, undefined);
    expect(answerOf(sent)).toMatchObject({ text: "Заказ принят." });
    expect(deps.notifyClient).toHaveBeenCalledWith(VIEW, "accepted");
    expect(editOf(sent)?.text).toContain("✅ Принял: <b>Курьер</b>");
    expect(editOf(sent)?.text).toContain("💬 Клиенту сообщено в Telegram");
    expect(buttonsOf(sent)).toEqual(["📦 Доставлен", "❌ Отменить"]);
  });

  it.each([
    ["deliver", "delivered"],
    ["cancel", "cancelled"],
  ] as const)("%s tells the client %s", async (action, event) => {
    const { bot, deps } = setup();
    await bot.handleUpdate(press(ADMIN, buildOrderCallback(action, ORDER_ID)));
    expect(deps.notifyClient).toHaveBeenCalledWith(VIEW, event);
  });

  it("refuses a stranger without touching the order", async () => {
    const { bot, deps, sent } = setup();
    await bot.handleUpdate(press(STRANGER, buildOrderCallback("accept", ORDER_ID)));
    expect(answerOf(sent)).toMatchObject({ show_alert: true });
    expect(deps.apply).not.toHaveBeenCalled();
    expect(editOf(sent)).toBeUndefined();
  });

  it("shows who already handled the order and refreshes the card, without telling the client again", async () => {
    const { bot, deps, sent } = setup({
      apply: vi.fn(async () => ({
        code: "already_handled" as const,
        status: "in_progress" as const,
        handledByName: "Анна",
        acceptedByName: "Анна",
      })),
    });
    await bot.handleUpdate(press(ADMIN, buildOrderCallback("accept", ORDER_ID)));
    expect(answerOf(sent)).toMatchObject({ text: "Заказ уже принял(а): Анна.", show_alert: true });
    expect(deps.notifyClient).not.toHaveBeenCalled();
    expect(editOf(sent)).toBeDefined();
  });

  it.each([
    ["not_found", "Заказ не найден."],
    ["error", "Не удалось выполнить действие. Попробуйте ещё раз."],
  ] as const)("reports %s", async (code, text) => {
    const { bot, deps, sent } = setup({ apply: vi.fn(async () => ({ code })) });
    await bot.handleUpdate(press(ADMIN, buildOrderCallback("accept", ORDER_ID)));
    expect(answerOf(sent)).toMatchObject({ text, show_alert: true });
    expect(deps.notifyClient).not.toHaveBeenCalled();
    expect(editOf(sent)).toBeUndefined();
  });

  it("offers a retry when the client message did not go through", async () => {
    const { bot, sent } = setup({
      notifyClient: vi.fn(async () => ({ telegram: "failed" as const, email: "skipped" as const })),
      loadNotifications: vi.fn(async () => [
        { event: "accepted", channel: "telegram", sentAt: null, lastError: "403: Forbidden" },
      ]),
    });
    await bot.handleUpdate(press(ADMIN, buildOrderCallback("accept", ORDER_ID)));
    expect(editOf(sent)?.text).toContain("⚠️ Сообщение клиенту в Telegram не доставлено");
    expect(buttonsOf(sent)).toContain("🔁 Повторить уведомление клиенту");
  });

  it("answers instead of staying silent when loading fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { bot, sent } = setup({ loadOrder: vi.fn(async () => Promise.reject(new Error("db down"))) });
    await bot.handleUpdate(press(ADMIN, buildOrderCallback("accept", ORDER_ID)));
    expect(sent.some((s) => s.method === "answerCallbackQuery")).toBe(true);
    error.mockRestore();
  });

  it("rejects damaged data", async () => {
    const { bot, deps, sent } = setup();
    await bot.handleUpdate(press(ADMIN, "order:accept:not-a-uuid"));
    expect(answerOf(sent)).toMatchObject({ text: "Неизвестное действие." });
    expect(deps.apply).not.toHaveBeenCalled();
  });
});

describe("escalated orders", () => {
  it("tell the admin chat when a handed-over order is accepted after all", async () => {
    const escalated = { ...VIEW, escalatedAt: "2026-11-05T13:15:00Z" };
    const { bot, deps } = setup({ loadOrder: vi.fn(async () => escalated) });
    await bot.handleUpdate(press(COURIER, buildOrderCallback("accept", ORDER_ID)));
    expect(deps.reportEscalationAccepted).toHaveBeenCalledWith(escalated);
  });

  it("stay quiet for an order that was never handed over, or on other buttons", async () => {
    const { bot, deps } = setup();
    await bot.handleUpdate(press(COURIER, buildOrderCallback("accept", ORDER_ID)));
    const escalated = setup({ loadOrder: vi.fn(async () => ({ ...VIEW, escalatedAt: "2026-11-05T13:15:00Z" })) });
    await escalated.bot.handleUpdate(press(ADMIN, buildOrderCallback("deliver", ORDER_ID)));
    expect(deps.reportEscalationAccepted).not.toHaveBeenCalled();
    expect(escalated.deps.reportEscalationAccepted).not.toHaveBeenCalled();
  });

  it("do not let a failed admin report break the button", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { bot, sent } = setup({
      loadOrder: vi.fn(async () => ({ ...VIEW, escalatedAt: "2026-11-05T13:15:00Z" })),
      reportEscalationAccepted: vi.fn(async () => Promise.reject(new Error("telegram down"))),
    });
    await bot.handleUpdate(press(COURIER, buildOrderCallback("accept", ORDER_ID)));
    expect(sent.some((s) => s.method === "editMessageText")).toBe(true);
    error.mockRestore();
  });
});

describe("roles", () => {
  it("lets a courier accept", async () => {
    const { bot, deps } = setup({ loadOrder: vi.fn(async () => VIEW) });
    await bot.handleUpdate(press(COURIER, buildOrderCallback("accept", ORDER_ID)));
    expect(deps.apply).toHaveBeenCalledWith(ORDER_ID, "accept", { telegramId: COURIER, name: "Курьер" }, undefined);
  });

  it("lets the courier who accepted mark delivery, only on their own order", async () => {
    const { bot, deps } = setup();
    await bot.handleUpdate(press(COURIER, buildOrderCallback("deliver", ORDER_ID)));
    expect(deps.apply).toHaveBeenCalledWith(ORDER_ID, "deliver", { telegramId: COURIER, name: "Курьер" }, COURIER);
  });

  it("does not let another courier mark delivery", async () => {
    const { bot, deps, sent } = setup();
    await bot.handleUpdate(press(OTHER_COURIER, buildOrderCallback("deliver", ORDER_ID)));
    expect(deps.apply).not.toHaveBeenCalled();
    expect(answerOf(sent)).toMatchObject({ text: "Отметить доставку может только принявший курьер или админ.", show_alert: true });
  });

  it("lets an admin mark delivery of anyone's order", async () => {
    const { bot, deps } = setup();
    await bot.handleUpdate(press(ADMIN, buildOrderCallback("deliver", ORDER_ID)));
    expect(deps.apply).toHaveBeenCalledWith(ORDER_ID, "deliver", { telegramId: ADMIN, name: "Админ" }, undefined);
  });

  it.each(["cancel", "notify"] as const)("does not let a courier %s", async (action) => {
    const { bot, deps, sent } = setup();
    await bot.handleUpdate(press(COURIER, buildOrderCallback(action, ORDER_ID)));
    expect(deps.apply).not.toHaveBeenCalled();
    expect(deps.notifyClient).not.toHaveBeenCalled();
    expect(answerOf(sent)).toMatchObject({ text: "Это может только админ.", show_alert: true });
  });

  it("offers new orders accept, refuse and admin cancel", async () => {
    const { bot, sent } = setup({ loadOrder: vi.fn(async () => NEW_VIEW) });
    await bot.handleUpdate(press(COURIER, buildOrderCallback("refuse", ORDER_ID)));
    expect(buttonsOf(sent)).toEqual(["✅ Принять", "🙅 Отказаться", "❌ Отменить заказ"]);
  });
});

describe("refuse button", () => {
  it("records the refusal, asks the courier for a reason in a reply and keeps the order open", async () => {
    const { bot, deps, sent } = setup({ loadOrder: vi.fn(async () => NEW_VIEW) });
    await bot.handleUpdate(press(COURIER, buildOrderCallback("refuse", ORDER_ID), "ivan"));

    expect(deps.decline).toHaveBeenCalledWith(ORDER_ID, { telegramId: COURIER, name: "Курьер" });
    expect(deps.apply).not.toHaveBeenCalled();
    expect(deps.notifyClient).not.toHaveBeenCalled();
    expect(answerOf(sent)).toMatchObject({ text: "Отказ записан. Напишите причину ответом на сообщение бота." });

    const prompt = sent.find((s) => s.method === "sendMessage")?.payload;
    expect(prompt).toMatchObject({
      chat_id: -100,
      text: "@ivan, напишите причину отказа от заказа №12 ответом на это сообщение.",
      reply_parameters: { message_id: 55 },
      reply_markup: { force_reply: true, selective: true },
    });
    expect(deps.saveDeclinePrompt).toHaveBeenCalledWith(ORDER_ID, COURIER, { chatId: -100, messageId: 77 });
    expect(editOf(sent)).toBeDefined();
  });

  it("mentions a courier without a username by link", async () => {
    const { bot, sent } = setup({ loadOrder: vi.fn(async () => NEW_VIEW) });
    await bot.handleUpdate(press(COURIER, buildOrderCallback("refuse", ORDER_ID)));
    const prompt = sent.find((s) => s.method === "sendMessage")?.payload;
    expect(prompt?.text).toContain(`<a href="tg://user?id=${COURIER}">Курьер</a>`);
  });

  it("lets an admin refuse too", async () => {
    const { bot, deps } = setup({ loadOrder: vi.fn(async () => NEW_VIEW) });
    await bot.handleUpdate(press(ADMIN, buildOrderCallback("refuse", ORDER_ID)));
    expect(deps.decline).toHaveBeenCalled();
  });

  it.each([
    ["already", "Вы уже отказались от этого заказа."],
    ["not_open", "Заказ уже не новый — отказываться не от чего."],
    ["not_found", "Заказ не найден."],
    ["error", "Не удалось выполнить действие. Попробуйте ещё раз."],
  ] as const)("answers %s without asking for a reason", async (result, text) => {
    const { bot, deps, sent } = setup({ decline: vi.fn(async () => result) });
    await bot.handleUpdate(press(COURIER, buildOrderCallback("refuse", ORDER_ID)));
    expect(answerOf(sent)).toMatchObject({ text, show_alert: true });
    expect(sent.some((s) => s.method === "sendMessage")).toBe(false);
    expect(deps.saveDeclinePrompt).not.toHaveBeenCalled();
  });

  it("keeps the refusal when the prompt cannot be sent", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { bot, deps, sent } = setup({
      loadOrder: vi.fn(async () => NEW_VIEW),
      saveDeclinePrompt: vi.fn(async () => Promise.reject(new Error("db down"))),
    });
    await bot.handleUpdate(press(COURIER, buildOrderCallback("refuse", ORDER_ID)));
    expect(deps.decline).toHaveBeenCalled();
    expect(editOf(sent)).toBeDefined();
    error.mockRestore();
  });

  it("refuses a stranger", async () => {
    const { bot, deps } = setup();
    await bot.handleUpdate(press(STRANGER, buildOrderCallback("refuse", ORDER_ID)));
    expect(deps.decline).not.toHaveBeenCalled();
  });
});

describe("retry button", () => {
  it("sends the message for the current status again", async () => {
    const { bot, deps, sent } = setup();
    await bot.handleUpdate(press(ADMIN, buildOrderCallback("notify", ORDER_ID)));
    expect(deps.apply).not.toHaveBeenCalled();
    expect(deps.notifyClient).toHaveBeenCalledWith(VIEW, "accepted");
    expect(answerOf(sent)).toMatchObject({ text: "Уведомление клиенту отправлено." });
    expect(editOf(sent)).toBeDefined();
  });

  it("warns when it fails again", async () => {
    const { bot, sent } = setup({ notifyClient: vi.fn(async () => ({ telegram: "failed" as const, email: "skipped" as const })) });
    await bot.handleUpdate(press(ADMIN, buildOrderCallback("notify", ORDER_ID)));
    expect(answerOf(sent)).toMatchObject({ show_alert: true });
  });

  it("has nothing to send for a new order", async () => {
    const { bot, deps, sent } = setup({ loadOrder: vi.fn(async () => ({ ...VIEW, status: "new" as const })) });
    await bot.handleUpdate(press(ADMIN, buildOrderCallback("notify", ORDER_ID)));
    expect(deps.notifyClient).not.toHaveBeenCalled();
    expect(answerOf(sent)).toMatchObject({ text: "Клиенту пока нечего сообщать." });
  });

  it("refuses a stranger", async () => {
    const { bot, deps } = setup();
    await bot.handleUpdate(press(STRANGER, buildOrderCallback("notify", ORDER_ID)));
    expect(deps.notifyClient).not.toHaveBeenCalled();
  });
});

describe("retryAnswer", () => {
  it("says what went out", () => {
    expect(retryAnswer({ telegram: "sent", email: "sent" })).toEqual({ text: "Уведомление клиенту отправлено.", alert: false });
    expect(retryAnswer({ telegram: "already_sent", email: "sent" })).toEqual({ text: "Уведомление клиенту отправлено.", alert: false });
    expect(retryAnswer({ telegram: "already_sent", email: "skipped" })).toEqual({ text: "Клиент уже получил уведомление.", alert: false });
  });

  it("names the channels that failed", () => {
    expect(retryAnswer({ telegram: "sent", email: "failed" })).toEqual({ text: "Не удалось отправить: письмо.", alert: true });
    expect(retryAnswer({ telegram: "failed", email: "failed" })).toEqual({
      text: "Не удалось отправить: сообщение в Telegram, письмо. Возможно, клиент заблокировал бота.",
      alert: true,
    });
  });

  it("reports a send in progress and a contact without channels", () => {
    expect(retryAnswer({ telegram: "busy", email: "sent" })).toEqual({ text: "Уведомление уже отправляется.", alert: false });
    expect(retryAnswer({ telegram: "skipped", email: "skipped" })).toEqual({
      text: "Клиент не подключён к боту и не указал email.",
      alert: true,
    });
  });
});

describe("other buttons", () => {
  it("lead buttons still reach their own handler", async () => {
    const { bot, deps, leadHandler } = setup();
    await bot.handleUpdate(press(ADMIN, `lead:take:${ORDER_ID}`));
    expect(leadHandler).toHaveBeenCalledTimes(1);
    expect(deps.apply).not.toHaveBeenCalled();
  });

  it("order buttons are not passed on to the lead handler", async () => {
    const { bot, leadHandler } = setup();
    await bot.handleUpdate(press(ADMIN, buildOrderCallback("accept", ORDER_ID)));
    expect(leadHandler).not.toHaveBeenCalled();
  });
});
