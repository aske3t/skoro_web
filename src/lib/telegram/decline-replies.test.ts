import { Bot } from "grammy";
import type { Update, UserFromGetMe } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import { FIXED_PRICE_DEAL } from "../orders/price-state";
import type { OrderView } from "../orders/status";
import { registerDeclineReplies, type DeclineReplyDeps } from "./decline-replies";

const BOT_ID = 1;
const COURIER = 300;
const ORDER: OrderView = {
  id: "o1",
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
  status: "new",
  acceptedAt: null,
  deliveredAt: null,
  cancelledAt: null,
  cancelledBy: null,
  handledByName: null,
  contactTelegramId: 42,
  contactEmail: null,
  fromAddress: "Brno",
  toAddress: "Brno",
  scheduledFor: null,
  acceptedByTgId: null,
  acceptedByName: null,
  escalatedAt: null,
  tgChatId: -100,
  tgMessageId: 55,
  declines: [{ courierTgId: COURIER, courierName: "Иван", reason: "сломалась машина", createdAt: "2026-12-15T12:00:00Z" }],
  priceDeal: FIXED_PRICE_DEAL,
};
const DECLINE = { id: "d1", orderId: "o1", courierTgId: COURIER, courierName: "Иван", reason: null };

type Sent = { method: string; payload: Record<string, unknown> };

function setup(overrides: Partial<DeclineReplyDeps> = {}) {
  const deps: DeclineReplyDeps = {
    findDecline: vi.fn(async () => DECLINE),
    saveReason: vi.fn(async () => true),
    loadOrder: vi.fn(async () => ORDER),
    loadNotifications: vi.fn(async () => []),
    reportDecline: vi.fn(async () => "sent" as const),
    reportLateReason: vi.fn(async () => "sent" as const),
    ...overrides,
  };
  const bot = new Bot("1:test", {
    botInfo: { id: BOT_ID, is_bot: true, first_name: "Skoro", username: "skoro_service_bot" } as UserFromGetMe,
  });
  const sent: Sent[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: true as never };
  });
  registerDeclineReplies(bot, deps);
  const after = vi.fn();
  bot.on("message", after);
  return { bot, deps, sent, after };
}

function reply(from: number, text: string, replyToFrom = BOT_ID, chatType: "supergroup" | "private" = "supergroup"): Update {
  const chat = chatType === "private" ? { id: from, type: "private", first_name: "Иван" } : { id: -100, type: "supergroup", title: "Заявки" };
  return {
    update_id: 1,
    message: {
      message_id: 90,
      date: 0,
      chat,
      from: { id: from, is_bot: false, first_name: "Иван" },
      text,
      reply_to_message: { message_id: 77, date: 0, chat, from: { id: replyToFrom, is_bot: true, first_name: "Skoro" } },
    },
  } as Update;
}

describe("decline reason replies", () => {
  it("saves the reason, tells the admins once and refreshes the card", async () => {
    const { bot, deps, sent } = setup();
    await bot.handleUpdate(reply(COURIER, "  сломалась машина "));

    expect(deps.findDecline).toHaveBeenCalledWith(-100, 77);
    expect(deps.saveReason).toHaveBeenCalledWith("d1", "сломалась машина");
    expect(deps.reportDecline).toHaveBeenCalledWith({
      orderId: "o1",
      orderNumber: 12,
      optionName: "Доставка по городу",
      clientName: "Клиент А",
      courierTgId: COURIER,
      courierName: "Иван",
      reason: "сломалась машина",
    });
    expect(deps.reportLateReason).not.toHaveBeenCalled();
    expect(sent.find((s) => s.method === "sendMessage")?.payload.text).toBe("Спасибо, причина передана менеджеру.");
    expect(sent.find((s) => s.method === "editMessageText")?.payload).toMatchObject({ chat_id: -100, message_id: 55 });
  });

  it("sends a late reason separately when the sweep already reported none", async () => {
    const { bot, deps } = setup({ reportDecline: vi.fn(async () => "already_sent" as const) });
    await bot.handleUpdate(reply(COURIER, "пробки"));
    expect(deps.reportLateReason).toHaveBeenCalledWith(expect.objectContaining({ reason: "пробки" }));
  });

  it("ignores a reply from someone else", async () => {
    const { bot, deps } = setup();
    await bot.handleUpdate(reply(999, "не я"));
    expect(deps.saveReason).not.toHaveBeenCalled();
    expect(deps.reportDecline).not.toHaveBeenCalled();
  });

  it("ignores a second reason", async () => {
    const { bot, deps } = setup({ findDecline: vi.fn(async () => ({ ...DECLINE, reason: "далеко" })) });
    await bot.handleUpdate(reply(COURIER, "ещё"));
    expect(deps.saveReason).not.toHaveBeenCalled();
  });

  it("does nothing more when the reason was saved concurrently", async () => {
    const { bot, deps } = setup({ saveReason: vi.fn(async () => false) });
    await bot.handleUpdate(reply(COURIER, "пробки"));
    expect(deps.reportDecline).not.toHaveBeenCalled();
  });

  it("passes on messages that are not replies to a refusal prompt", async () => {
    const { bot, deps, after } = setup({ findDecline: vi.fn(async () => null) });
    await bot.handleUpdate(reply(COURIER, "просто ответ"));
    expect(after).toHaveBeenCalledTimes(1);

    await bot.handleUpdate(reply(COURIER, "ответ человеку", 555));
    await bot.handleUpdate(reply(COURIER, "в личке", BOT_ID, "private"));
    expect(after).toHaveBeenCalledTimes(3);
    expect(deps.findDecline).toHaveBeenCalledTimes(1);
  });

  it("logs instead of crashing when the database fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { bot } = setup({ findDecline: vi.fn(async () => Promise.reject(new Error("db down"))) });
    await expect(bot.handleUpdate(reply(COURIER, "пробки"))).resolves.toBeUndefined();
    error.mockRestore();
  });
});
