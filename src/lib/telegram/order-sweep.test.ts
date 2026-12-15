import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../orders/sweep.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../orders/sweep.ts")>()),
  findOrdersWithoutCard: vi.fn(),
}));
vi.mock("../notifications/deliver.ts", () => ({ deliverOnce: vi.fn() }));
vi.mock("../orders/status.ts", () => ({ loadOrderView: vi.fn() }));
vi.mock("../orders/queries.ts", () => ({ saveOrderMessage: vi.fn() }));
vi.mock("./order-messages.ts", () => ({ sendOrderCard: vi.fn() }));

import { deliverOnce } from "../notifications/deliver.ts";
import { saveOrderMessage } from "../orders/queries.ts";
import { loadOrderView, type OrderView } from "../orders/status.ts";
import { findOrdersWithoutCard } from "../orders/sweep.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { sendOrderCard } from "./order-messages.ts";
import { runOrderSweep } from "./order-sweep";

const db = {} as AdminClient;
const NOW = new Date("2026-12-15T12:00:00Z");
const VIEW = { id: "o1", number: 7, status: "new" } as OrderView;

beforeEach(() => {
  vi.stubEnv("TELEGRAM_CHAT_ID", "-100");
  vi.mocked(findOrdersWithoutCard).mockResolvedValue(["o1"]);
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
    expect(await runOrderSweep(db, NOW)).toEqual({ cardsResent: 1, cardsFailed: 0, cardsGivenUp: 0 });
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
    expect(await runOrderSweep(db, NOW)).toEqual({ cardsResent: 0, cardsFailed: 1, cardsGivenUp: 1 });
  });

  it("goes on with the next order when one throws", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(findOrdersWithoutCard).mockResolvedValue(["o1", "o2"]);
    vi.mocked(deliverOnce).mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce("sent");
    expect(await runOrderSweep(db, NOW)).toEqual({ cardsResent: 1, cardsFailed: 1, cardsGivenUp: 0 });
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
    expect(await runOrderSweep(db, NOW)).toEqual({ cardsResent: 0, cardsFailed: 1, cardsGivenUp: 0 });
    expect(String(thrown)).toContain("order not found");
    expect(sendOrderCard).not.toHaveBeenCalled();
  });

  it("does nothing when there is nothing to do", async () => {
    vi.mocked(findOrdersWithoutCard).mockResolvedValue([]);
    expect(await runOrderSweep(db, NOW)).toEqual({ cardsResent: 0, cardsFailed: 0, cardsGivenUp: 0 });
    expect(deliverOnce).not.toHaveBeenCalled();
  });
});
