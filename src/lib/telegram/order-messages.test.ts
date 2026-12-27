import { HttpError } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = {
  sendMessage: vi.fn(async () => ({ message_id: 55, chat: { id: -100 } })),
  sendPhoto: vi.fn(async () => ({})),
};
vi.mock("./bot-api.ts", () => ({ botApi: vi.fn(() => api) }));

import type { PlacedOrder } from "../orders/place-order";
import { FIXED_PRICE_DEAL } from "../orders/price-state";
import type { OrderView } from "../orders/status";
import { botApi } from "./bot-api.ts";
import { parseOrderCallback } from "./order-callback";
import {
  buildOrderCard,
  buildOrderKeyboard,
  CARD_SEPARATOR,
  clientDeliveryState,
  formatOrderCard,
  orderStatusNotes,
  sendOrderCard,
  sendOrderReceived,
  sendOrderStatus,
  sendTariffAlert,
} from "./order-messages";

const ORDER_ID = "33333333-3333-4333-8333-333333333333";
const ORDER: PlacedOrder = {
  id: ORDER_ID,
  number: 12,
  optionName: "Доставка по городу",
  clientName: "Клиент <А>",
  contactName: "Анна",
  contactPhone: "+420777000111",
  summary: [
    { field: "pickup", label: "Откуда", value: "Склад, Brno" },
    { field: "deliveryAddress", label: "Куда", value: "Brno & Co" },
    { field: "comment", label: "Комментарий по заказу", value: "x".repeat(1500) },
  ],
  slotLabel: "Экспресс",
  total: 220,
  buyoutFee: null,
  buyout: null,
  paymentMethod: "invoice",
};

beforeEach(() => vi.stubEnv("TELEGRAM_CHAT_ID", "-100"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("formatOrderCard", () => {
  const card = formatOrderCard(ORDER);

  it("shows the number, option, client, contact, summary, slot, price and payment", () => {
    expect(card).toContain("<b>Новый заказ №12 · Доставка по городу</b>");
    expect(card).toContain('Контакт: Анна, <a href="tel:+420777000111">+420777000111</a>');
    expect(card).toContain("Откуда: Склад, Brno");
    expect(card).toContain("Слот: Экспресс · Цена: 220 Kč");
    expect(card).toContain("Оплата: по счёту");
    expect(card).toContain(`ID: ${ORDER_ID}`);
  });

  it("escapes data", () => {
    expect(card).toContain("Клиент: Клиент &lt;А&gt;");
    expect(card).toContain("Куда: Brno &amp; Co");
  });

  it("splits the card into blocks with separators", () => {
    const blocks = card.split(`\n${CARD_SEPARATOR}\n`);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toContain("Контакт: Анна");
    expect(blocks[1]).toContain("Откуда: Склад, Brno");
    expect(blocks[2]).toContain("Оплата: по счёту");
  });

  describe("with a buyout", () => {
    const withBuyout = formatOrderCard({
      ...ORDER,
      summary: [...ORDER.summary, { field: "buyout", label: "💰 Выкуп", value: "1200 Kč, заказ №<A-17>" }],
      total: 270,
      buyoutFee: 50,
      buyout: { amount: 1200, orderRef: "<A-17>" },
    });

    it("puts the buyout into its own bold block before the price", () => {
      const blocks = withBuyout.split(`\n${CARD_SEPARATOR}\n`);
      expect(blocks).toHaveLength(4);
      expect(blocks[2]).toBe(
        [
          "<b>💰 Выкуп: заплатить 1200 Kč</b>",
          "<b>Заказ или бронь: №&lt;A-17&gt;</b>",
          "Чек — фото ответом на это сообщение.",
        ].join("\n"),
      );
      // В сводке выкуп не повторяется.
      expect(blocks[1]).not.toContain("Выкуп");
    });

    it("names the fee so it is not taken for the buyout amount", () => {
      expect(withBuyout).toContain("Цена: 270 Kč (доставка 220 + комиссия за выкуп 50)");
      expect(card).not.toContain("выкуп");
    });

    it("leaves out the order number when there is none", () => {
      const noRef = formatOrderCard({ ...ORDER, total: 270, buyoutFee: 50, buyout: { amount: 300, orderRef: null } });
      expect(noRef).toContain("<b>💰 Выкуп: заплатить 300 Kč</b>\nЧек — фото ответом на это сообщение.");
    });
  });

  it("fits a long comment into the Telegram limit", () => {
    expect(card.length).toBeLessThan(4096);
    expect(card).toContain("…");
  });
});

describe("buildOrderKeyboard", () => {
  const actionsOf = (keyboard: ReturnType<typeof buildOrderKeyboard>) =>
    keyboard.inline_keyboard.flat().map((button) => parseOrderCallback(button.callback_data)?.action);

  it("offers a new order accept and refuse, and the admin cancel on its own row", () => {
    const [[accept, refuse], [cancel]] = buildOrderKeyboard(ORDER_ID).inline_keyboard;
    expect([accept.text, refuse.text, cancel.text]).toEqual(["✅ Принять", "🙅 Отказаться", "❌ Отменить заказ"]);
    expect(parseOrderCallback(accept.callback_data)).toEqual({ action: "accept", orderId: ORDER_ID });
    expect(parseOrderCallback(refuse.callback_data)).toEqual({ action: "refuse", orderId: ORDER_ID });
    expect(parseOrderCallback(cancel.callback_data)).toEqual({ action: "cancel", orderId: ORDER_ID });
  });

  it("follows the status", () => {
    expect(actionsOf(buildOrderKeyboard(ORDER_ID, "in_progress"))).toEqual(["deliver", "cancel"]);
    expect(buildOrderKeyboard(ORDER_ID, "delivered").inline_keyboard).toEqual([]);
    expect(buildOrderKeyboard(ORDER_ID, "cancelled").inline_keyboard).toEqual([]);
  });

  it("adds the retry on its own row", () => {
    expect(buildOrderKeyboard(ORDER_ID, "in_progress", true).inline_keyboard.map((row) => row.length)).toEqual([2, 1]);
    expect(actionsOf(buildOrderKeyboard(ORDER_ID, "delivered", true))).toEqual(["notify"]);
  });
});

describe("card after a button press", () => {
  const VIEW: OrderView = {
    ...ORDER,
    status: "in_progress",
    acceptedAt: "2026-11-05T13:05:00Z",
    deliveredAt: null,
    cancelledAt: null,
    cancelledBy: null,
    handledByName: "Админ <1>",
    contactTelegramId: 42,
    contactEmail: null,
    fromAddress: "Склад, Brno",
    toAddress: "Brno & Co",
    scheduledFor: null,
    acceptedByTgId: null,
    acceptedByName: null,
    escalatedAt: null,
    tgChatId: -100,
    tgMessageId: 55,
    declines: [],
    priceDeal: FIXED_PRICE_DEAL,
  };
  const SENT = [{ event: "accepted", channel: "telegram", sentAt: "2026-11-05T13:05:01Z", lastError: null }];
  const EMAIL_SENT = [{ event: "accepted", channel: "email", sentAt: "2026-11-05T13:05:01Z", lastError: null }];
  const WITH_EMAIL = { ...VIEW, contactEmail: "a@example.test" };

  it("names who acted last and when each step happened", () => {
    expect(orderStatusNotes(VIEW)).toEqual(["✅ Принял: <b>Админ &lt;1&gt;</b> · 05.11.2026, 14:05"]);
    expect(
      orderStatusNotes({ ...VIEW, status: "delivered", deliveredAt: "2026-11-05T15:00:00Z", handledByName: "Борис" }),
    ).toEqual(["✅ Принял · 05.11.2026, 14:05", "📦 Доставлен: <b>Борис</b> · 05.11.2026, 16:00"]);
  });

  it("keeps the name of who accepted even after others acted", () => {
    const delivered = {
      ...VIEW,
      status: "delivered" as const,
      deliveredAt: "2026-11-05T15:00:00Z",
      handledByName: "Админ",
      acceptedByName: "Курьер",
    };
    expect(orderStatusNotes(delivered)[0]).toBe("✅ Принял: <b>Курьер</b> · 05.11.2026, 14:05");
  });

  it("tells a cancellation before acceptance from one after", () => {
    const cancelled = { ...VIEW, status: "cancelled" as const, cancelledAt: "2026-11-05T15:00:00Z" };
    expect(orderStatusNotes({ ...cancelled, acceptedAt: null }).at(-1)).toMatch(/^❌ Отменён до принятия/);
    expect(orderStatusNotes(cancelled).at(-1)).toMatch(/^❌ Отменён: /);
  });

  it("says when the client cancelled", () => {
    const cancelled = { ...VIEW, status: "cancelled" as const, cancelledAt: "2026-11-05T15:00:00Z", cancelledBy: "client" };
    expect(orderStatusNotes(cancelled).at(-1)).toBe("❌ Отменён клиентом · 05.11.2026, 16:00");
  });

  it("marks an order handed over to the manager", () => {
    const escalated = { ...VIEW, status: "new" as const, acceptedAt: null, escalatedAt: "2026-11-05T13:15:00Z" };
    expect(orderStatusNotes(escalated)).toEqual(["⏰ Передан менеджеру · 05.11.2026, 14:15"]);
  });

  it("lists courier refusals with reasons, escaped", () => {
    const refused = {
      ...VIEW,
      status: "new" as const,
      acceptedAt: null,
      declines: [
        { courierTgId: 1, courierName: "Ольга", reason: "далеко <очень>", createdAt: "2026-11-05T13:02:00Z" },
        { courierTgId: 2, courierName: "Пётр", reason: null, createdAt: "2026-11-05T13:04:00Z" },
      ],
    };
    expect(orderStatusNotes(refused)).toEqual([
      "🙅 Отказался: Ольга — далеко &lt;очень&gt;",
      "🙅 Отказался: Пётр — причина не указана",
    ]);
  });

  it("says whether the client got the message on each channel", () => {
    expect(clientDeliveryState({ ...VIEW, status: "new" }, [])).toBeNull();
    expect(clientDeliveryState(VIEW, SENT)).toEqual({ telegram: "sent", email: "skipped" });
    expect(clientDeliveryState(VIEW, [{ ...SENT[0], sentAt: null, lastError: "403" }])).toEqual({ telegram: "pending", email: "skipped" });
    expect(clientDeliveryState({ ...WITH_EMAIL, contactTelegramId: null }, [])).toEqual({ telegram: "skipped", email: "pending" });
    expect(clientDeliveryState(WITH_EMAIL, [...SENT, ...EMAIL_SENT])).toEqual({ telegram: "sent", email: "sent" });
    expect(clientDeliveryState({ ...VIEW, contactEmail: "  " }, SENT)).toEqual({ telegram: "sent", email: "skipped" });
    // Уведомление о прошлом статусе не считается: важно, знает ли клиент о текущем.
    expect(clientDeliveryState({ ...WITH_EMAIL, status: "delivered" }, [...SENT, ...EMAIL_SENT])).toEqual({
      telegram: "pending",
      email: "pending",
    });
  });

  it("builds the text and buttons together", () => {
    const sent = buildOrderCard(VIEW, SENT);
    expect(sent.text).toContain("💬 Клиенту сообщено в Telegram");
    expect(sent.text).toContain("📧 У контакта нет email, письмо не отправлено");
    expect(sent.keyboard.inline_keyboard).toHaveLength(1);

    const pending = buildOrderCard(VIEW, []);
    expect(pending.text).toContain("⚠️ Сообщение клиенту в Telegram не доставлено");
    expect(pending.keyboard.inline_keyboard).toHaveLength(2);

    const unlinked = buildOrderCard({ ...VIEW, contactTelegramId: null }, []);
    expect(unlinked.text).toContain("💬 Клиент не подключён к боту");
    expect(unlinked.keyboard.inline_keyboard).toHaveLength(1);
  });

  it("offers a retry when only the email did not go through", () => {
    const card = buildOrderCard(WITH_EMAIL, SENT);
    expect(card.text).toContain("💬 Клиенту сообщено в Telegram");
    expect(card.text).toContain("⚠️ Письмо клиенту не отправлено");
    expect(card.keyboard.inline_keyboard.at(-1)?.[0].text).toBe("🔁 Повторить уведомление клиенту");

    const done = buildOrderCard(WITH_EMAIL, [...SENT, ...EMAIL_SENT]);
    expect(done.text).toContain("📧 Клиенту отправлено письмо");
    expect(done.keyboard.inline_keyboard).toHaveLength(1);
  });

  it("keeps a new card without notes", () => {
    const card = buildOrderCard({ ...VIEW, status: "new", acceptedAt: null }, []);
    expect(card.text).toBe(formatOrderCard(ORDER));
  });
});

describe("sendOrderCard", () => {
  it("posts the card from the service bot with buttons and returns where it is", async () => {
    expect(await sendOrderCard(ORDER)).toEqual({ chatId: -100, messageId: 55 });
    expect(botApi).toHaveBeenCalledWith("service");
    expect(api.sendMessage).toHaveBeenCalledWith(
      "-100",
      expect.stringContaining("Новый заказ №12"),
      expect.objectContaining({ parse_mode: "HTML", reply_markup: buildOrderKeyboard(ORDER_ID) }),
    );
    expect(api.sendPhoto).not.toHaveBeenCalled();
  });

  it("sends the photo as a reply to the card", async () => {
    await sendOrderCard(ORDER, { bytes: new Uint8Array([0xff, 0xd8, 0xff]), type: "image/jpeg" });
    expect(api.sendPhoto).toHaveBeenCalledWith("-100", expect.anything(), { reply_parameters: { message_id: 55 } });
  });

  it("keeps the card when the photo fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    api.sendPhoto.mockRejectedValueOnce(new Error("too big"));
    await expect(
      sendOrderCard(ORDER, { bytes: new Uint8Array([0xff, 0xd8, 0xff]), type: "image/jpeg" }),
    ).resolves.toEqual({ chatId: -100, messageId: 55 });
    error.mockRestore();
  });

  it("retries the card once after a network error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    api.sendMessage.mockRejectedValueOnce(new HttpError("Network request for 'sendMessage' failed!", new Error("socket hang up")));
    expect(await sendOrderCard(ORDER)).toEqual({ chatId: -100, messageId: 55 });
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("fails without a group to post to", async () => {
    vi.stubEnv("TELEGRAM_CHAT_ID", "");
    await expect(sendOrderCard(ORDER)).rejects.toThrow("TELEGRAM_CHAT_ID");
  });
});

describe("client and admin messages", () => {
  it("tells the client from the client bot", async () => {
    await sendOrderReceived(42, 12);
    expect(botApi).toHaveBeenCalledWith("client");
    expect(api.sendMessage).toHaveBeenCalledWith(42, "Заказ №12 получен, ждёт подтверждения");
  });

  it("tells the client that the manager sets the price of a negotiated order (P-62)", async () => {
    await sendOrderReceived(42, 30, { negotiated: true });
    expect(botApi).toHaveBeenCalledWith("client");
    expect(api.sendMessage).toHaveBeenCalledWith(42, "Заказ №30 получен. Менеджер назначит цену и пришлёт её сюда на подтверждение.");
  });

  it.each([
    ["accepted", "Заказ №12 принят в работу."],
    ["delivered", "Заказ №12 доставлен. Спасибо, что выбрали Skoro!"],
    ["cancelled", "Заказ №12 отменён. Если это ошибка, позвоните нам: +420 795 402 571"],
  ] as const)("tells the client %s from the client bot", async (event, text) => {
    await sendOrderStatus(42, event, 12);
    expect(botApi).toHaveBeenCalledWith("client");
    expect(api.sendMessage).toHaveBeenCalledWith(42, text);
  });

  it("passes a send failure on, so it can be recorded", async () => {
    api.sendMessage.mockRejectedValueOnce(new Error("403: Forbidden: bot was blocked by the user"));
    await expect(sendOrderStatus(42, "accepted", 12)).rejects.toThrow("blocked");
  });

  it("alerts the group about a broken tariff from the service bot", async () => {
    await sendTariffAlert("Клиент А", "Доставка по городу");
    expect(botApi).toHaveBeenCalledWith("service");
    expect(api.sendMessage).toHaveBeenCalledWith("-100", expect.stringContaining("клиент «Клиент А», опция «Доставка по городу»"));
  });
});
