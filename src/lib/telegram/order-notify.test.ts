import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../notifications/deliver.ts", () => ({ deliverOnce: vi.fn() }));
vi.mock("./order-messages.ts", () => ({ sendOrderStatus: vi.fn(async () => {}) }));

import { deliverOnce } from "../notifications/deliver.ts";
import type { OrderView } from "../orders/status";
import type { AdminClient } from "../supabase/admin.ts";
import { sendOrderStatus } from "./order-messages.ts";
import { notifyClientAboutOrder } from "./order-notify";

const db = {} as AdminClient;
const VIEW = {
  id: "order-1",
  number: 12,
  contactTelegramId: 42,
} as OrderView;

afterEach(() => vi.clearAllMocks());

describe("notifyClientAboutOrder", () => {
  it("sends once per event to the contact's Telegram", async () => {
    vi.mocked(deliverOnce).mockImplementation(async (_db, _key, _recipient, send) => {
      await send();
      return "sent";
    });
    expect(await notifyClientAboutOrder(db, VIEW, "accepted")).toBe("sent");
    expect(deliverOnce).toHaveBeenCalledWith(
      db,
      { entity: "order", entityId: "order-1", event: "accepted", channel: "telegram" },
      "42",
      expect.any(Function),
    );
    expect(sendOrderStatus).toHaveBeenCalledWith(42, "accepted", 12);
  });

  it("skips a contact without Telegram", async () => {
    expect(await notifyClientAboutOrder(db, { ...VIEW, contactTelegramId: null }, "accepted")).toBe("not_linked");
    expect(deliverOnce).not.toHaveBeenCalled();
  });

  it("passes on the delivery result", async () => {
    vi.mocked(deliverOnce).mockResolvedValue("already_sent");
    expect(await notifyClientAboutOrder(db, VIEW, "delivered")).toBe("already_sent");
  });

  it("never throws: the status is already saved", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(deliverOnce).mockRejectedValue(new Error("db down"));
    expect(await notifyClientAboutOrder(db, VIEW, "cancelled")).toBe("failed");
    error.mockRestore();
  });
});
