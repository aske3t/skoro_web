import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = { sendMessage: vi.fn<(...args: unknown[]) => Promise<object>>(async () => ({})) };
vi.mock("./bot-api.ts", () => ({ botApi: vi.fn(() => api) }));
vi.mock("../notifications/deliver.ts", () => ({ deliverOnce: vi.fn() }));
vi.mock("../email/resend.ts", () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));

import { sendEmail } from "../email/resend.ts";
import { deliverOnce } from "../notifications/deliver.ts";
import { FIXED_PRICE_DEAL, type PriceDeal } from "../orders/price-state";
import type { OrderView } from "../orders/status";
import type { AdminClient } from "../supabase/admin.ts";
import { botApi } from "./bot-api.ts";
import { notifyClientAboutPrice } from "./order-price-client";

const db = {} as AdminClient;
const ORDER_ID = "44444444-4444-4444-8444-444444444444";
const SET_AT = "2026-12-27T11:30:00.123+00:00";
const STAMP = Date.parse(SET_AT);

const offered: PriceDeal = { ...FIXED_PRICE_DEAL, state: "awaiting_confirmation", offered: 450, note: "С ожиданием", setAt: SET_AT };
const view = (over: Partial<OrderView> = {}) =>
  ({
    id: ORDER_ID,
    number: 30,
    contactName: "Anna",
    contactTelegramId: 42,
    contactEmail: "anna@example.test",
    fromAddress: null,
    toAddress: null,
    scheduledFor: null,
    total: null,
    buyoutFee: null,
    buyout: null,
    paymentMethod: "cash",
    priceDeal: offered,
    ...over,
  }) as OrderView;

beforeEach(() => {
  vi.mocked(deliverOnce).mockImplementation(async (_db, _key, _recipient, send) => {
    await send();
    return "sent";
  });
});
afterEach(() => vi.clearAllMocks());

const events = () => vi.mocked(deliverOnce).mock.calls.map(([, key]) => `${key.event}/${key.channel}`);

describe("notifyClientAboutPrice", () => {
  it("sends the offer with buttons from the client bot and a letter, once per price", async () => {
    expect(await notifyClientAboutPrice(db, view(), "offer")).toEqual({ telegram: "sent", email: "sent" });
    expect(events()).toEqual([`price_offer:${STAMP}/telegram`, `price_offer:${STAMP}/email`]);
    expect(botApi).toHaveBeenCalledWith("client");
    expect(api.sendMessage).toHaveBeenCalledWith(42, expect.stringContaining("Цена заказа №30: 450 Kč"), {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "✅ Подтвердить", callback_data: `pc:y:${ORDER_ID}:${STAMP}` },
            { text: "❌ Отказаться", callback_data: `pc:n:${ORDER_ID}:${STAMP}` },
          ],
        ],
      },
    });
    expect(vi.mocked(api.sendMessage).mock.calls[0][1]).toContain("Комментарий менеджера: С ожиданием");
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "anna@example.test", subject: "Cena objednávky č. 30", idempotencyKey: `order-price_offer:${STAMP}/${ORDER_ID}` }),
    );
  });

  it("writes only a letter when the client agreed in the bot", async () => {
    const agreed = view({ total: 450, priceDeal: { ...offered, state: "agreed", confirmedBy: "client" } });
    expect(await notifyClientAboutPrice(db, agreed, "agreed")).toEqual({ telegram: "skipped", email: "sent" });
    expect(events()).toEqual(["price_agreed/email"]);
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ subject: "Cena objednávky č. 30 je potvrzena" }));
  });

  it("tells the client in the bot when an admin agreed for them", async () => {
    const agreed = view({ total: 450, priceDeal: { ...offered, state: "agreed", confirmedBy: "admin" } });
    expect(await notifyClientAboutPrice(db, agreed, "agreed")).toEqual({ telegram: "sent", email: "sent" });
    expect(api.sendMessage).toHaveBeenCalledWith(42, "Цена заказа №30 согласована: 450 Kč. Заказ передан курьерам.");
  });

  it("skips channels the contact does not have and orders without a price", async () => {
    expect(await notifyClientAboutPrice(db, view({ contactTelegramId: null, contactEmail: " " }), "offer")).toEqual({
      telegram: "skipped",
      email: "skipped",
    });
    expect(await notifyClientAboutPrice(db, view({ priceDeal: FIXED_PRICE_DEAL }), "offer")).toEqual({
      telegram: "skipped",
      email: "skipped",
    });
    expect(deliverOnce).not.toHaveBeenCalled();
  });

  it("reports a blocked bot as failed and still sends the letter", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(api.sendMessage).mockRejectedValueOnce(new Error("Forbidden: bot was blocked by the user"));
    vi.mocked(deliverOnce).mockImplementation(async (_db, _key, _recipient, send) => {
      try {
        await send();
        return "sent";
      } catch {
        return "failed";
      }
    });
    expect(await notifyClientAboutPrice(db, view(), "offer")).toEqual({ telegram: "failed", email: "sent" });
  });
});
