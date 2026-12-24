import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = { sendMessage: vi.fn(async () => ({})) };
vi.mock("./bot-api.ts", () => ({ botApi: vi.fn(() => api) }));
vi.mock("../notifications/deliver.ts", () => ({ deliverOnce: vi.fn() }));
vi.mock("../orders/status.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../orders/status.ts")>()),
  loadOrderView: vi.fn(),
}));
vi.mock("../orders/media.ts", () => ({ listOrderMedia: vi.fn(), mediaLink: vi.fn() }));

import { deliverOnce } from "../notifications/deliver.ts";
import { listOrderMedia, mediaLink } from "../orders/media.ts";
import type { PlacedOrder } from "../orders/place-order";
import { loadOrderView, type OrderView } from "../orders/status.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { CARD_SEPARATOR } from "./order-messages";
import { formatPriceRequest, priceRequestKeyboard, reportPriceRequest } from "./order-price";

const db = {} as AdminClient;
const ORDER: PlacedOrder = {
  id: "o1",
  number: 30,
  optionName: "Задача",
  clientName: "Клиент <А>",
  contactName: "Анна",
  contactPhone: "+420777000111",
  summary: [
    { field: "task", label: "Задача", value: "Вывезти мебель & коробки" },
    { field: "point", label: "Откуда", value: "Склад, Brno" },
    { field: "vehicles", label: "Машина", value: "грузовая" },
  ],
  slotLabel: "—",
  total: null,
  buyoutFee: null,
  buyout: null,
  paymentMethod: "invoice",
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

describe("formatPriceRequest", () => {
  it("gives the admins everything to set the price, escaped", () => {
    expect(formatPriceRequest(ORDER)).toBe(
      [
        "💬 <b>Нужна цена: заказ №30 · Задача</b>",
        "Клиент: Клиент &lt;А&gt;",
        'Контакт: Анна, <a href="tel:+420777000111">+420777000111</a>',
        CARD_SEPARATOR,
        "Задача: Вывезти мебель &amp; коробки",
        "Откуда: Склад, Brno",
        "Машина: грузовая",
        CARD_SEPARATOR,
        "Оплата: по счёту",
        "ID: o1",
        "",
        "Курьеры заказ не видят: в группу он уйдёт, когда цену согласуют с клиентом.",
      ].join("\n"),
    );
  });

  it("works without a number and a phone", () => {
    const text = formatPriceRequest({ ...ORDER, number: null, contactPhone: null });
    expect(text).toContain("💬 <b>Нужна цена: заказ · Задача</b>");
    expect(text).toContain("Контакт: Анна\n");
  });
});

describe("priceRequestKeyboard", () => {
  it("links the photo and the video", () => {
    expect(priceRequestKeyboard({ photo: "https://p", video: "https://v" })).toEqual({
      inline_keyboard: [[{ text: "🖼 Фото", url: "https://p" }, { text: "🎥 Видео", url: "https://v" }]],
    });
    expect(priceRequestKeyboard({ photo: null, video: "https://v" })).toEqual({
      inline_keyboard: [[{ text: "🎥 Видео", url: "https://v" }]],
    });
  });

  it("has no buttons without files", () => {
    expect(priceRequestKeyboard({ photo: null, video: null })).toBeUndefined();
  });
});

describe("reportPriceRequest", () => {
  const VIEW = { ...ORDER, status: "new" } as OrderView;

  it("sends one message per order to the admin chat with links to the files", async () => {
    vi.mocked(loadOrderView).mockResolvedValue(VIEW);
    vi.mocked(listOrderMedia).mockResolvedValue([
      { kind: "photo", path: "c/p.jpg" },
      { kind: "video", path: "c/v.mov" },
    ]);
    vi.mocked(mediaLink).mockImplementation(async (_db, path) => `https://signed/${path}`);

    expect(await reportPriceRequest(db, "o1", 5)).toBe("sent");

    expect(deliverOnce).toHaveBeenCalledWith(
      db,
      { entity: "order", entityId: "o1", event: "price_request", channel: "telegram" },
      "-500",
      expect.any(Function),
      expect.any(Date),
      { maxAttempts: 5 },
    );
    // Ссылки живут неделю.
    expect(mediaLink).toHaveBeenCalledWith(db, "c/v.mov", 7 * 24 * 60 * 60);
    expect(api.sendMessage).toHaveBeenCalledWith("-500", formatPriceRequest(VIEW), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: {
        inline_keyboard: [[{ text: "🖼 Фото", url: "https://signed/c/p.jpg" }, { text: "🎥 Видео", url: "https://signed/c/v.mov" }]],
      },
    });
  });

  it("fails the attempt for a missing order: the sweep stops after the attempts", async () => {
    vi.mocked(loadOrderView).mockResolvedValue(null);
    vi.mocked(deliverOnce).mockImplementation(async (_db, _key, _recipient, send) => {
      await expect(send()).rejects.toThrow("order not found");
      return "failed";
    });
    expect(await reportPriceRequest(db, "o1")).toBe("failed");
    expect(api.sendMessage).not.toHaveBeenCalled();
  });
});
