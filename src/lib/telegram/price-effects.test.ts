import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = {
  sendMessage: vi.fn(async () => ({})),
  sendPhoto: vi.fn(async () => ({})),
  sendVideo: vi.fn(async () => ({})),
};
vi.mock("./bot-api.ts", () => ({ botApi: vi.fn(() => api) }));
vi.mock("../notifications/deliver.ts", () => ({ deliverOnce: vi.fn() }));
vi.mock("../orders/media.ts", () => ({ listOrderMedia: vi.fn(async () => []), mediaLink: vi.fn() }));
vi.mock("../orders/queries.ts", () => ({ saveOrderMessage: vi.fn() }));
vi.mock("../orders/status.ts", () => ({ loadOrderView: vi.fn() }));
vi.mock("./order-messages.ts", () => ({ sendOrderCard: vi.fn(async () => ({ chatId: -100, messageId: 55 })) }));
vi.mock("./order-price.ts", () => ({ MEDIA_LINK_TTL_S: 604800, reportPriceAgreed: vi.fn(async () => "sent") }));
vi.mock("./order-price-client.ts", () => ({ notifyClientAboutPrice: vi.fn(async () => ({ telegram: "skipped", email: "sent" })) }));

import { deliverOnce } from "../notifications/deliver.ts";
import { listOrderMedia, mediaLink } from "../orders/media.ts";
import { FIXED_PRICE_DEAL } from "../orders/price-state";
import { saveOrderMessage } from "../orders/queries.ts";
import { loadOrderView, type OrderView } from "../orders/status.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { sendOrderCard } from "./order-messages.ts";
import { reportPriceAgreed } from "./order-price.ts";
import { notifyClientAboutPrice } from "./order-price-client.ts";
import { afterPriceAgreed, sendCardWithMedia } from "./price-effects";

const db = {} as AdminClient;
const MB = 1024 * 1024;
const AGREED = {
  id: "o1",
  number: 30,
  total: 450,
  priceDeal: { ...FIXED_PRICE_DEAL, state: "agreed", confirmedBy: "admin" },
} as OrderView;

beforeEach(() => {
  vi.stubEnv("TELEGRAM_CHAT_ID", "-100");
  vi.mocked(loadOrderView).mockResolvedValue(AGREED);
  vi.mocked(mediaLink).mockImplementation(async (_db, path) => `https://signed/${path}`);
  vi.mocked(deliverOnce).mockImplementation(async (_db, _key, _recipient, send) => {
    await send();
    return "sent";
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("afterPriceAgreed", () => {
  it("posts the card through notifications, then tells the client and the admins", async () => {
    await afterPriceAgreed(db, "o1", "Анна");
    expect(deliverOnce).toHaveBeenCalledWith(
      db,
      { entity: "order", entityId: "o1", event: "card", channel: "telegram" },
      "-100",
      expect.any(Function),
      expect.any(Date),
      { maxAttempts: 5 },
    );
    expect(sendOrderCard).toHaveBeenCalledWith(AGREED);
    expect(saveOrderMessage).toHaveBeenCalledWith(db, "o1", -100, 55);
    expect(notifyClientAboutPrice).toHaveBeenCalledWith(db, AGREED, "agreed");
    expect(reportPriceAgreed).toHaveBeenCalledWith(db, AGREED, "Анна");
  });

  it("does nothing for an order whose price is not agreed", async () => {
    vi.mocked(loadOrderView).mockResolvedValue({ ...AGREED, priceDeal: { ...AGREED.priceDeal, state: "awaiting_confirmation" } });
    await afterPriceAgreed(db, "o1", null);
    expect(sendOrderCard).not.toHaveBeenCalled();
    expect(notifyClientAboutPrice).not.toHaveBeenCalled();
  });

  it("still tells everyone when the card fails: the sweep resends it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(deliverOnce).mockRejectedValueOnce(new Error("db down"));
    await afterPriceAgreed(db, "o1", null);
    expect(notifyClientAboutPrice).toHaveBeenCalled();
    expect(reportPriceAgreed).toHaveBeenCalled();
  });
});

describe("sendCardWithMedia", () => {
  it("replies to the card with the photo, then the video", async () => {
    vi.mocked(listOrderMedia).mockResolvedValue([
      { kind: "video", path: "c/v.mp4", size: 8 * MB },
      { kind: "photo", path: "c/p.jpg", size: MB },
    ]);
    await sendCardWithMedia(db, AGREED);
    const reply = { reply_parameters: { message_id: 55 } };
    expect(api.sendPhoto).toHaveBeenCalledWith(-100, "https://signed/c/p.jpg", reply);
    expect(api.sendVideo).toHaveBeenCalledWith(-100, "https://signed/c/v.mp4", { ...reply, supports_streaming: true });
    expect(vi.mocked(api.sendPhoto).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.sendVideo).mock.invocationCallOrder[0]);
  });

  it("links a video too big for Telegram to fetch, and one it refused", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(listOrderMedia).mockResolvedValue([
      { kind: "video", path: "c/big.mov", size: 45 * MB },
      { kind: "photo", path: "c/p.heic", size: MB },
    ]);
    vi.mocked(api.sendPhoto).mockRejectedValueOnce(new Error("Bad Request: wrong file identifier/HTTP URL specified"));
    await sendCardWithMedia(db, AGREED);
    expect(api.sendVideo).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenCalledWith(-100, "🎥 Видео к заказу", {
      reply_parameters: { message_id: 55 },
      reply_markup: { inline_keyboard: [[{ text: "🎥 Видео к заказу", url: "https://signed/c/big.mov" }]] },
    });
    expect(api.sendMessage).toHaveBeenCalledWith(-100, "🖼 Фото к заказу", expect.anything());
  });

  it("keeps the card when the files fail", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(listOrderMedia).mockRejectedValue(new Error("db down"));
    await expect(sendCardWithMedia(db, AGREED)).resolves.toBeUndefined();
    expect(saveOrderMessage).toHaveBeenCalled();
  });
});
