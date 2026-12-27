import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../orders/sweep.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../orders/sweep.ts")>()),
  findOrdersWithoutCard: vi.fn(),
  findDeclinesWithoutReason: vi.fn(),
  findOrdersToEscalate: vi.fn(),
  markEscalated: vi.fn(),
  findEscalationsToReport: vi.fn(),
  findPriceRequestsToSend: vi.fn(),
  findPriceRemindersToSend: vi.fn(),
}));
vi.mock("../orders/media.ts", () => ({ findExpiredMedia: vi.fn(), removeMedia: vi.fn(), listOrderMedia: vi.fn(async () => []) }));
vi.mock("./order-price.ts", () => ({ reportPriceRequest: vi.fn(), reportPriceReminder: vi.fn() }));
vi.mock("./order-price-client.ts", () => ({ notifyClientAboutPrice: vi.fn() }));
vi.mock("../notifications/deliver.ts", () => ({ deliverOnce: vi.fn(), listNotifications: vi.fn(async () => []) }));
vi.mock("./bot-api.ts", () => ({ botApi: vi.fn(() => ({})) }));
vi.mock("./order-callbacks.ts", () => ({ renderOrderCard: vi.fn() }));
vi.mock("../orders/status.ts", () => ({ loadOrderView: vi.fn() }));
vi.mock("../orders/queries.ts", () => ({ saveOrderMessage: vi.fn() }));
vi.mock("./order-messages.ts", () => ({ sendOrderCard: vi.fn() }));
vi.mock("./order-admin.ts", () => ({ reportDecline: vi.fn(), reportEscalation: vi.fn() }));

import { deliverOnce } from "../notifications/deliver.ts";
import { findExpiredMedia, removeMedia } from "../orders/media.ts";
import { saveOrderMessage } from "../orders/queries.ts";
import { loadOrderView, type OrderView } from "../orders/status.ts";
import {
  findDeclinesWithoutReason,
  findEscalationsToReport,
  findOrdersToEscalate,
  findOrdersWithoutCard,
  findPriceRemindersToSend,
  findPriceRequestsToSend,
  markEscalated,
  PRICE_REQUEST_MAX_ATTEMPTS,
} from "../orders/sweep.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { reportDecline, reportEscalation } from "./order-admin.ts";
import { renderOrderCard } from "./order-callbacks.ts";
import { sendOrderCard } from "./order-messages.ts";
import { reportPriceReminder, reportPriceRequest } from "./order-price.ts";
import { runOrderSweep } from "./order-sweep";

const db = {} as AdminClient;
const NOW = new Date("2026-12-15T12:00:00Z");
const VIEW = { id: "o1", number: 7, status: "new", optionName: "Доставка", clientName: "Клиент" } as OrderView;

beforeEach(() => {
  vi.stubEnv("TELEGRAM_CHAT_ID", "-100");
  vi.mocked(findOrdersWithoutCard).mockResolvedValue(["o1"]);
  vi.mocked(findDeclinesWithoutReason).mockResolvedValue([]);
  vi.mocked(findOrdersToEscalate).mockResolvedValue([]);
  vi.mocked(findEscalationsToReport).mockResolvedValue([]);
  vi.mocked(markEscalated).mockResolvedValue(true);
  vi.mocked(findPriceRequestsToSend).mockResolvedValue([]);
  vi.mocked(findPriceRemindersToSend).mockResolvedValue([]);
  vi.mocked(findExpiredMedia).mockResolvedValue([]);
  vi.mocked(reportEscalation).mockResolvedValue("sent");
  vi.mocked(reportDecline).mockResolvedValue("sent");
  vi.mocked(loadOrderView).mockResolvedValue(VIEW);
  vi.mocked(sendOrderCard).mockResolvedValue({ chatId: -100, messageId: 55 });
  vi.mocked(deliverOnce).mockImplementation(async (_db, _key, _recipient, send) => {
    await send();
    return "sent";
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("runOrderSweep — card resend", () => {
  it("resends a missing card once, through notifications, and saves where it is", async () => {
    expect(await runOrderSweep(db, NOW)).toEqual({ escalated: 0, cardsResent: 1, cardsFailed: 0, cardsGivenUp: 0, declinesReported: 0, priceRequestsSent: 0, priceRemindersSent: 0, mediaRemoved: 0 });
    expect(deliverOnce).toHaveBeenCalledWith(
      db,
      { entity: "order", entityId: "o1", event: "card", channel: "telegram" },
      "-100",
      expect.any(Function),
      expect.any(Date),
      { maxAttempts: 5 },
    );
    expect(sendOrderCard).toHaveBeenCalledWith(VIEW);
    expect(saveOrderMessage).toHaveBeenCalledWith(db, "o1", -100, 55);
  });

  it("counts failures and given-up cards", async () => {
    vi.mocked(findOrdersWithoutCard).mockResolvedValue(["o1", "o2", "o3", "o4"]);
    vi.mocked(deliverOnce)
      .mockResolvedValueOnce("failed")
      .mockResolvedValueOnce("exhausted")
      .mockResolvedValueOnce("busy")
      .mockResolvedValueOnce("already_sent");
    expect(await runOrderSweep(db, NOW)).toEqual({ escalated: 0, cardsResent: 0, cardsFailed: 1, cardsGivenUp: 1, declinesReported: 0, priceRequestsSent: 0, priceRemindersSent: 0, mediaRemoved: 0 });
  });

  it("goes on with the next order when one throws", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(findOrdersWithoutCard).mockResolvedValue(["o1", "o2"]);
    vi.mocked(deliverOnce).mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce("sent");
    expect(await runOrderSweep(db, NOW)).toEqual({ escalated: 0, cardsResent: 1, cardsFailed: 1, cardsGivenUp: 0, declinesReported: 0, priceRequestsSent: 0, priceRemindersSent: 0, mediaRemoved: 0 });
    error.mockRestore();
  });

  it("fails the attempt when the order is gone, so notifications records it", async () => {
    vi.mocked(loadOrderView).mockResolvedValue(null);
    let thrown: unknown;
    vi.mocked(deliverOnce).mockImplementation(async (_db, _key, _recipient, send) => {
      try {
        await send();
        return "sent";
      } catch (error) {
        thrown = error;
        return "failed";
      }
    });
    expect(await runOrderSweep(db, NOW)).toEqual({ escalated: 0, cardsResent: 0, cardsFailed: 1, cardsGivenUp: 0, declinesReported: 0, priceRequestsSent: 0, priceRemindersSent: 0, mediaRemoved: 0 });
    expect(String(thrown)).toContain("order not found");
    expect(sendOrderCard).not.toHaveBeenCalled();
  });

  it("does nothing when there is nothing to do", async () => {
    vi.mocked(findOrdersWithoutCard).mockResolvedValue([]);
    expect(await runOrderSweep(db, NOW)).toEqual({ escalated: 0, cardsResent: 0, cardsFailed: 0, cardsGivenUp: 0, declinesReported: 0, priceRequestsSent: 0, priceRemindersSent: 0, mediaRemoved: 0 });
    expect(deliverOnce).not.toHaveBeenCalled();
  });
});

describe("runOrderSweep — refusals without a reason", () => {
  it("tells the admins once that no reason was given", async () => {
    vi.mocked(findOrdersWithoutCard).mockResolvedValue([]);
    vi.mocked(findDeclinesWithoutReason).mockResolvedValue([{ orderId: "o1", courierTgId: 300, courierName: "Иван" }]);
    expect(await runOrderSweep(db, NOW)).toMatchObject({ declinesReported: 1 });
    expect(reportDecline).toHaveBeenCalledWith(db, {
      orderId: "o1",
      orderNumber: 7,
      optionName: "Доставка",
      clientName: "Клиент",
      courierTgId: 300,
      courierName: "Иван",
      reason: null,
    });
  });

  it("does not count an already reported refusal, and survives a failure", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(findOrdersWithoutCard).mockResolvedValue([]);
    vi.mocked(findDeclinesWithoutReason).mockResolvedValue([
      { orderId: "o1", courierTgId: 1, courierName: "А" },
      { orderId: "o2", courierTgId: 2, courierName: "Б" },
    ]);
    vi.mocked(reportDecline).mockResolvedValueOnce("already_sent").mockRejectedValueOnce(new Error("telegram down"));
    expect(await runOrderSweep(db, NOW)).toMatchObject({ declinesReported: 0, priceRequestsSent: 0, priceRemindersSent: 0, mediaRemoved: 0 });
    expect(reportDecline).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });
});

describe("runOrderSweep — handover to the manager", () => {
  beforeEach(() => vi.mocked(findOrdersWithoutCard).mockResolvedValue([]));

  it("marks overdue orders, reports them once and refreshes the card", async () => {
    vi.mocked(findOrdersToEscalate).mockResolvedValue(["o1"]);
    vi.mocked(findEscalationsToReport).mockResolvedValue(["o1"]);
    vi.mocked(loadOrderView).mockResolvedValue({ ...VIEW, tgChatId: -100, tgMessageId: 55 } as OrderView);

    expect(await runOrderSweep(db, NOW)).toMatchObject({ escalated: 1 });
    expect(markEscalated).toHaveBeenCalledWith(db, "o1", NOW);
    expect(reportEscalation).toHaveBeenCalledWith(db, expect.objectContaining({ id: "o1" }), 5);
    expect(renderOrderCard).toHaveBeenCalledWith(expect.anything(), { chatId: -100, messageId: 55 }, expect.anything(), []);
  });

  it("does not refresh a card that never reached the group", async () => {
    vi.mocked(findEscalationsToReport).mockResolvedValue(["o1"]);
    vi.mocked(loadOrderView).mockResolvedValue({ ...VIEW, tgChatId: null, tgMessageId: null } as OrderView);
    expect(await runOrderSweep(db, NOW)).toMatchObject({ escalated: 1 });
    expect(renderOrderCard).not.toHaveBeenCalled();
  });

  it("leaves a failed report for the next run", async () => {
    vi.mocked(findEscalationsToReport).mockResolvedValue(["o1"]);
    vi.mocked(loadOrderView).mockResolvedValue({ ...VIEW, tgChatId: -100, tgMessageId: 55 } as OrderView);
    vi.mocked(reportEscalation).mockResolvedValue("failed");
    expect(await runOrderSweep(db, NOW)).toMatchObject({ escalated: 0 });
    expect(renderOrderCard).not.toHaveBeenCalled();
  });

  it("goes on after a failure", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(findOrdersToEscalate).mockResolvedValue(["o1", "o2"]);
    vi.mocked(markEscalated).mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce(true);
    await runOrderSweep(db, NOW);
    expect(markEscalated).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });
});

describe("rule 4: price requests (P-62)", () => {
  beforeEach(() => {
    vi.mocked(findOrdersWithoutCard).mockResolvedValue([]);
  });

  it("sends the missing «price needed» messages with limited attempts", async () => {
    vi.mocked(findPriceRequestsToSend).mockResolvedValue(["o1", "o2"]);
    vi.mocked(reportPriceRequest).mockResolvedValueOnce("sent").mockResolvedValueOnce("failed");
    expect(await runOrderSweep(db, NOW)).toMatchObject({ priceRequestsSent: 1 });
    expect(reportPriceRequest).toHaveBeenCalledWith(db, "o1", PRICE_REQUEST_MAX_ATTEMPTS);
    expect(reportPriceRequest).toHaveBeenCalledWith(db, "o2", PRICE_REQUEST_MAX_ATTEMPTS);
  });

  it("goes on after a failure", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(findPriceRequestsToSend).mockResolvedValue(["o1", "o2"]);
    vi.mocked(reportPriceRequest).mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce("sent");
    expect(await runOrderSweep(db, NOW)).toMatchObject({ priceRequestsSent: 1 });
    error.mockRestore();
  });
});

describe("rule 5: media cleanup (P-62)", () => {
  beforeEach(() => {
    vi.mocked(findOrdersWithoutCard).mockResolvedValue([]);
  });

  it("removes expired files and counts them", async () => {
    const rows = [
      { id: "m1", path: "a.mp4" },
      { id: "m2", path: "b.png" },
    ];
    vi.mocked(findExpiredMedia).mockResolvedValue(rows);
    expect(await runOrderSweep(db, NOW)).toMatchObject({ mediaRemoved: 2 });
    expect(findExpiredMedia).toHaveBeenCalledWith(db, NOW);
    expect(removeMedia).toHaveBeenCalledWith(db, rows);
  });

  it("does not fail the sweep when storage refuses", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(findExpiredMedia).mockResolvedValue([{ id: "m1", path: "a.mp4" }]);
    vi.mocked(removeMedia).mockRejectedValueOnce(new Error("storage down"));
    expect(await runOrderSweep(db, NOW)).toMatchObject({ mediaRemoved: 0 });
    error.mockRestore();
  });
});

describe("runOrderSweep — price reminders (rule 6)", () => {
  it("reminds once about an order waiting for a price", async () => {
    vi.mocked(findOrdersWithoutCard).mockResolvedValue([]);
    vi.mocked(findPriceRemindersToSend).mockResolvedValue(["o1"]);
    vi.mocked(reportPriceReminder).mockResolvedValue("sent");
    expect(await runOrderSweep(db, NOW)).toMatchObject({ priceRemindersSent: 1 });
    expect(reportPriceReminder).toHaveBeenCalledWith(db, VIEW, PRICE_REQUEST_MAX_ATTEMPTS);
  });

  it("keeps sweeping when a reminder fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(findOrdersWithoutCard).mockResolvedValue([]);
    vi.mocked(findPriceRemindersToSend).mockResolvedValue(["o1"]);
    vi.mocked(reportPriceReminder).mockRejectedValue(new Error("telegram down"));
    expect(await runOrderSweep(db, NOW)).toMatchObject({ priceRemindersSent: 0, mediaRemoved: 0 });
  });
});
