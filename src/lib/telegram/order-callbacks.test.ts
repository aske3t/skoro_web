import { Bot } from "grammy";
import type { Update, UserFromGetMe } from "grammy/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderView } from "../orders/status";
import { buildOrderCallback } from "./order-callback";
import { registerOrderCallbacks, retryAnswer, type OrderCallbackDeps } from "./order-callbacks";

const ADMIN = 100;
const STRANGER = 200;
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
  paymentMethod: "invoice",
  status: "in_progress",
  acceptedAt: "2026-11-05T13:05:00Z",
  deliveredAt: null,
  cancelledAt: null,
  handledByName: "Админ",
  contactTelegramId: 42,
  contactEmail: null,
  fromAddress: "Brno, Skladová 1",
  toAddress: "Brno",
  scheduledFor: null,
};

type Sent = { method: string; payload: Record<string, unknown> };

function setup(overrides: Partial<OrderCallbackDeps> = {}) {
  const deps: OrderCallbackDeps = {
    apply: vi.fn(async () => ({ code: "ok" as const })),
    loadOrder: vi.fn(async () => VIEW),
    notifyClient: vi.fn(async () => ({ telegram: "sent" as const, email: "skipped" as const })),
    loadNotifications: vi.fn(async () => [
      { event: "accepted", channel: "telegram", sentAt: "2026-11-05T13:05:01Z", lastError: null },
    ]),
    ...overrides,
  };
  const bot = new Bot("1:test", {
    botInfo: { id: 1, is_bot: true, first_name: "Skoro", username: "skoro_service_bot" } as UserFromGetMe,
  });
  const sent: Sent[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: true as never };
  });
  registerOrderCallbacks(bot, deps);
  // Как обработчик кнопок заявок: стоит следом и отвечает на всё остальное.
  const leadHandler = vi.fn();
  bot.on("callback_query:data", leadHandler);
  return { bot, deps, sent, leadHandler };
}

function press(from: number, data: string): Update {
  return {
    update_id: 1,
    callback_query: {
      id: "1",
      from: { id: from, is_bot: false, first_name: "Админ" },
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

beforeEach(() => vi.stubEnv("TELEGRAM_ADMIN_IDS", String(ADMIN)));
afterEach(() => vi.unstubAllEnvs());

describe("order buttons", () => {
  it("accept: moves the order, tells the client and rebuilds the card", async () => {
    const { bot, deps, sent } = setup();
    await bot.handleUpdate(press(ADMIN, buildOrderCallback("accept", ORDER_ID)));

    expect(deps.apply).toHaveBeenCalledWith(ORDER_ID, "accept", { telegramId: ADMIN, name: "Админ" });
    expect(answerOf(sent)).toMatchObject({ text: "Заказ принят." });
    expect(deps.notifyClient).toHaveBeenCalledWith(VIEW, "accepted");
    expect(editOf(sent)?.text).toContain("✅ Принят: <b>Админ</b>");
    expect(editOf(sent)?.text).toContain("💬 Клиенту сообщено в Telegram");
    expect(buttonsOf(sent)).toEqual(["📦 Доставлен", "🚫 Отменить"]);
  });

  it.each([
    ["decline", "cancelled"],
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
      apply: vi.fn(async () => ({ code: "already_handled" as const, status: "in_progress" as const, handledByName: "Анна" })),
    });
    await bot.handleUpdate(press(ADMIN, buildOrderCallback("accept", ORDER_ID)));
    expect(answerOf(sent)).toMatchObject({ text: "Заказ уже обработал(а): Анна.", show_alert: true });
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
