import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../notifications/deliver.ts", () => ({ deliverOnce: vi.fn() }));
vi.mock("./order-messages.ts", () => ({ sendOrderStatus: vi.fn(async () => {}) }));
vi.mock("../email/resend.ts", () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));

import { sendEmail } from "../email/resend.ts";
import { deliverOnce, type NotificationKey } from "../notifications/deliver.ts";
import type { OrderView } from "../orders/status";
import type { AdminClient } from "../supabase/admin.ts";
import { sendOrderStatus } from "./order-messages.ts";
import { notifyClientAboutOrder } from "./order-notify";

const db = {} as AdminClient;
const VIEW = {
  id: "order-1",
  number: 12,
  contactName: "Anna",
  contactTelegramId: 42,
  contactEmail: "anna@example.test",
  fromAddress: "Brno, Skladová 1",
  toAddress: "Brno, Veveří 2",
  scheduledFor: null,
  total: 220,
  paymentMethod: "invoice",
} as OrderView;

const keyOf = (channel: "telegram" | "email", event = "accepted"): NotificationKey => ({
  entity: "order",
  entityId: "order-1",
  event,
  channel,
});

beforeEach(() => {
  vi.mocked(deliverOnce).mockImplementation(async (_db, _key, _recipient, send) => {
    await send();
    return "sent";
  });
});

afterEach(() => vi.clearAllMocks());

describe("notifyClientAboutOrder", () => {
  it("sends once per event to the contact's Telegram and email", async () => {
    expect(await notifyClientAboutOrder(db, VIEW, "accepted")).toEqual({ telegram: "sent", email: "sent" });

    expect(deliverOnce).toHaveBeenCalledWith(db, keyOf("telegram"), "42", expect.any(Function));
    expect(deliverOnce).toHaveBeenCalledWith(db, keyOf("email"), "anna@example.test", expect.any(Function));
    expect(sendOrderStatus).toHaveBeenCalledWith(42, "accepted", 12);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "anna@example.test",
        subject: "Objednávka č. 12 byla přijata",
        idempotencyKey: "order-accepted/order-1",
        attachments: [expect.objectContaining({ contentId: "skoro-logo" })],
      }),
    );
  });

  it("skips a channel the contact does not have", async () => {
    expect(await notifyClientAboutOrder(db, { ...VIEW, contactTelegramId: null }, "delivered")).toEqual({
      telegram: "skipped",
      email: "sent",
    });
    expect(await notifyClientAboutOrder(db, { ...VIEW, contactEmail: " " }, "delivered")).toEqual({
      telegram: "sent",
      email: "skipped",
    });
    expect(deliverOnce).toHaveBeenCalledTimes(2);
  });

  it("records a refused email as a failure, so the card offers a retry", async () => {
    vi.mocked(sendEmail).mockResolvedValueOnce({ ok: false, code: "not_configured" });
    let emailError: unknown;
    vi.mocked(deliverOnce).mockImplementation(async (_db, key, _recipient, send) => {
      try {
        await send();
        return "sent";
      } catch (error) {
        if (key.channel === "email") emailError = error;
        return "failed";
      }
    });
    expect(await notifyClientAboutOrder(db, VIEW, "cancelled")).toEqual({ telegram: "sent", email: "failed" });
    expect(String(emailError)).toContain("not_configured");
  });

  it("passes on the delivery result of each channel", async () => {
    vi.mocked(deliverOnce).mockImplementation(async (_db, key) => (key.channel === "telegram" ? "already_sent" : "busy"));
    expect(await notifyClientAboutOrder(db, VIEW, "delivered")).toEqual({ telegram: "already_sent", email: "busy" });
  });

  it("never throws, and one channel failing does not stop the other", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(deliverOnce).mockImplementation(async (_db, key) => {
      if (key.channel === "telegram") throw new Error("db down");
      return "sent";
    });
    expect(await notifyClientAboutOrder(db, VIEW, "cancelled")).toEqual({ telegram: "failed", email: "sent" });
    error.mockRestore();
  });
});
