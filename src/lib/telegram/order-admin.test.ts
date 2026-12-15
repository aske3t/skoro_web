import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = { sendMessage: vi.fn(async () => ({})) };
vi.mock("./bot-api.ts", () => ({ botApi: vi.fn(() => api) }));
vi.mock("../notifications/deliver.ts", () => ({ deliverOnce: vi.fn() }));

import { deliverOnce } from "../notifications/deliver.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { botApi } from "./bot-api.ts";
import { formatDeclineReport, formatLateReason, reportDecline, reportLateReason, type DeclineReport } from "./order-admin";

const db = {} as AdminClient;
const REPORT: DeclineReport = {
  orderId: "o1",
  orderNumber: 12,
  optionName: "Доставка по городу",
  clientName: "Клиент <А>",
  courierTgId: 300,
  courierName: "Иван",
  reason: "далеко",
};

beforeEach(() => {
  vi.stubEnv("TELEGRAM_ADMIN_CHAT_ID", "-500");
  vi.mocked(deliverOnce).mockImplementation(async (_db, _key, _recipient, send) => {
    await send();
    return "sent";
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("decline messages", () => {
  it("name the courier, the order and the reason, escaped", () => {
    expect(formatDeclineReport(REPORT)).toBe(
      "🙅 Курьер <b>Иван</b> отказался от заказа №12 · Доставка по городу · Клиент &lt;А&gt;\nПричина: далеко",
    );
    expect(formatDeclineReport({ ...REPORT, reason: null })).toContain("Причина не указана.");
    expect(formatLateReason({ ...REPORT, reason: "далеко" })).toBe(
      "Причина отказа <b>Иван</b> от заказа №12 · Доставка по городу · Клиент &lt;А&gt;: далеко",
    );
  });

  it("go once to the admin chat from the service bot", async () => {
    expect(await reportDecline(db, REPORT)).toBe("sent");
    expect(deliverOnce).toHaveBeenCalledWith(
      db,
      { entity: "order", entityId: "o1", event: "decline:300", channel: "telegram" },
      "-500",
      expect.any(Function),
    );
    expect(botApi).toHaveBeenCalledWith("service");
    expect(api.sendMessage).toHaveBeenCalledWith("-500", expect.stringContaining("Иван"), expect.objectContaining({ parse_mode: "HTML" }));
  });

  it("use a separate event for a late reason", async () => {
    await reportLateReason(db, { ...REPORT, reason: "далеко" });
    expect(deliverOnce).toHaveBeenCalledWith(
      db,
      { entity: "order", entityId: "o1", event: "decline_reason:300", channel: "telegram" },
      "-500",
      expect.any(Function),
    );
  });

  it("fail the attempt when the admin chat is not set", async () => {
    vi.stubEnv("TELEGRAM_ADMIN_CHAT_ID", "");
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
    expect(await reportDecline(db, REPORT)).toBe("failed");
    expect(String(thrown)).toContain("TELEGRAM_ADMIN_CHAT_ID");
  });
});
