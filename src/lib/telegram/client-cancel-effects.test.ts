import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = { sendMessage: vi.fn(async () => ({})) };
vi.mock("./bot-api.ts", () => ({ botApi: vi.fn(() => api) }));
vi.mock("../orders/status.ts", () => ({ loadOrderView: vi.fn() }));
vi.mock("../notifications/deliver.ts", () => ({ listNotifications: vi.fn(async () => []) }));
vi.mock("./order-callbacks.ts", () => ({ renderOrderCard: vi.fn() }));
vi.mock("./order-notify.ts", () => ({ notifyClientAboutOrder: vi.fn() }));
vi.mock("./order-price.ts", () => ({ reportCancelBeforeAgreement: vi.fn(async () => "sent") }));

import { FIXED_PRICE_DEAL } from "../orders/price-state.ts";
import { loadOrderView, type OrderView } from "../orders/status.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { afterClientCancel } from "./client-cancel-effects";
import { renderOrderCard } from "./order-callbacks.ts";
import { notifyClientAboutOrder } from "./order-notify.ts";
import { reportCancelBeforeAgreement } from "./order-price.ts";

const db = {} as AdminClient;
const ORDER = {
  id: "o1",
  number: 21,
  tgChatId: -100,
  tgMessageId: 55,
  acceptedByTgId: null,
  acceptedByName: null,
  priceDeal: FIXED_PRICE_DEAL,
} as OrderView;

beforeEach(() => vi.mocked(loadOrderView).mockResolvedValue(ORDER));
afterEach(() => vi.clearAllMocks());

describe("afterClientCancel", () => {
  it("tells the client and refreshes the group card", async () => {
    await afterClientCancel(db, "o1");
    expect(notifyClientAboutOrder).toHaveBeenCalledWith(db, ORDER, "cancelled");
    expect(renderOrderCard).toHaveBeenCalledWith(api, { chatId: -100, messageId: 55 }, ORDER, []);
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(reportCancelBeforeAgreement).not.toHaveBeenCalled();
  });

  it("tells the admins about a negotiated order cancelled before the price was agreed", async () => {
    const waiting = {
      ...ORDER,
      tgChatId: null,
      tgMessageId: null,
      priceDeal: { ...FIXED_PRICE_DEAL, state: "awaiting_confirmation", offered: 450 },
    } as OrderView;
    vi.mocked(loadOrderView).mockResolvedValue(waiting);
    await afterClientCancel(db, "o1");
    expect(notifyClientAboutOrder).toHaveBeenCalledWith(db, waiting, "cancelled");
    expect(reportCancelBeforeAgreement).toHaveBeenCalledWith(db, waiting);
    expect(renderOrderCard).not.toHaveBeenCalled();
  });

  it("mentions the courier who accepted, as a reply to the card", async () => {
    vi.mocked(loadOrderView).mockResolvedValue({ ...ORDER, acceptedByTgId: 300, acceptedByName: "Иван <1>" } as OrderView);
    await afterClientCancel(db, "o1");
    expect(api.sendMessage).toHaveBeenCalledWith(
      -100,
      '<a href="tg://user?id=300">Иван &lt;1&gt;</a>, заказ №21 отменён клиентом.',
      { parse_mode: "HTML", reply_parameters: { message_id: 55 } },
    );
  });

  it("skips the card when it never reached the group", async () => {
    vi.mocked(loadOrderView).mockResolvedValue({ ...ORDER, tgChatId: null, tgMessageId: null } as OrderView);
    await afterClientCancel(db, "o1");
    expect(notifyClientAboutOrder).toHaveBeenCalled();
    expect(renderOrderCard).not.toHaveBeenCalled();
  });

  it("does nothing for an unknown order", async () => {
    vi.mocked(loadOrderView).mockResolvedValue(null);
    await afterClientCancel(db, "o1");
    expect(notifyClientAboutOrder).not.toHaveBeenCalled();
  });
});
