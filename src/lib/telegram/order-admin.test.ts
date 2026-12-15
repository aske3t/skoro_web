import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = { sendMessage: vi.fn(async () => ({})) };
vi.mock("./bot-api.ts", () => ({ botApi: vi.fn(() => api) }));
vi.mock("../notifications/deliver.ts", () => ({ deliverOnce: vi.fn() }));

import { deliverOnce } from "../notifications/deliver.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { botApi } from "./bot-api.ts";
import type { OrderView } from "../orders/status";
import {
  formatDeclineReport,
  formatEscalation,
  formatLateReason,
  messageLink,
  reportDecline,
  reportEscalation,
  reportEscalationAccepted,
  reportLateReason,
  type DeclineReport,
} from "./order-admin";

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

const ORDER = {
  id: "o1",
  number: 12,
  optionName: "Доставка по городу",
  slotLabel: "Экспресс",
  total: 220,
  clientName: "Клиент А",
  contactName: "Анна",
  contactPhone: "+420777000111",
  contactEmail: "anna@example.test",
  summary: [{ field: "pickup", label: "Откуда", value: "Brno <1>" }],
  declines: [
    { courierTgId: 1, courierName: "Иван", reason: "далеко", createdAt: "2026-12-15T11:52:00Z" },
    { courierTgId: 2, courierName: "Пётр", reason: null, createdAt: "2026-12-15T11:53:00Z" },
  ],
  escalatedAt: "2026-12-15T12:00:00Z",
  tgChatId: -1001234567890,
  tgMessageId: 55,
  acceptedByName: null,
} as unknown as OrderView;

describe("messageLink", () => {
  it("links to a supergroup message and nothing else", () => {
    expect(messageLink(-1001234567890, 55)).toBe("https://t.me/c/1234567890/55");
    expect(messageLink(-12345, 55)).toBeNull();
    expect(messageLink(-1001234567890, null)).toBeNull();
    expect(messageLink(null, 55)).toBeNull();
  });
});

describe("escalation messages", () => {
  it("give the manager what is needed to find a courier and call the client", () => {
    const text = formatEscalation(ORDER);
    expect(text).toContain("⏰ <b>Заказ №12 не принят за 10 минут</b> · передан 15.12.2026, 13:00");
    expect(text).toContain("Доставка по городу · Экспресс · 220 Kč");
    expect(text).toContain('Контакт: Анна, <a href="tel:+420777000111">+420777000111</a> · anna@example.test');
    expect(text).toContain("Откуда: Brno &lt;1&gt;");
    expect(text).toContain("• Иван — далеко");
    expect(text).toContain("• Пётр — причина не указана");
    expect(text).toContain('<a href="https://t.me/c/1234567890/55">Карточка в группе</a>');
  });

  it("warn when the card never reached the group", () => {
    const text = formatEscalation({ ...ORDER, tgChatId: null, tgMessageId: null, declines: [], contactPhone: null });
    expect(text).toContain("⚠️ Карточка в группу «Заявки» не дошла");
    expect(text).toContain("телефона нет");
    expect(text).not.toContain("Отказы:");
  });

  it("go once through notifications with a cap on attempts", async () => {
    await reportEscalation(db, ORDER, 5);
    expect(deliverOnce).toHaveBeenCalledWith(
      db,
      { entity: "order", entityId: "o1", event: "escalated", channel: "telegram" },
      "-500",
      expect.any(Function),
      expect.any(Date),
      { maxAttempts: 5 },
    );
  });

  it("tell the admins who accepted a handed-over order", async () => {
    await reportEscalationAccepted(db, { ...ORDER, acceptedByName: "Иван" } as OrderView);
    expect(deliverOnce).toHaveBeenCalledWith(
      db,
      { entity: "order", entityId: "o1", event: "escalation_accepted", channel: "telegram" },
      "-500",
      expect.any(Function),
    );
    expect(api.sendMessage).toHaveBeenCalledWith("-500", "✅ Заказ №12 принят: <b>Иван</b>", expect.anything());
  });
});
