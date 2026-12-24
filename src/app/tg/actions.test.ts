import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signInitData } from "@/test-utils/telegram-init-data";
import type { Json } from "@/types/database";

const afterCallbacks: (() => unknown)[] = [];
vi.mock("next/server", () => ({ after: vi.fn((fn: () => unknown) => afterCallbacks.push(fn)) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({ db: true })) }));
vi.mock("@/lib/telegram/contacts", () => ({ resolveClientContact: vi.fn() }));
vi.mock("@/lib/orders/options", () => ({ loadClientOption: vi.fn() }));
vi.mock("@/lib/orders/queries", () => ({ loadClientLocations: vi.fn(), saveOrderMessage: vi.fn() }));
vi.mock("@/lib/orders/place-order", () => ({ placeOrder: vi.fn(), previewPrice: vi.fn() }));
vi.mock("@/lib/orders/media", () => ({
  claimVideo: vi.fn(),
  linkMedia: vi.fn(),
  startVideoUpload: vi.fn(),
  storePhoto: vi.fn(),
}));
vi.mock("@/lib/telegram/order-price", () => ({ reportPriceRequest: vi.fn() }));
vi.mock("@/lib/telegram/order-messages", () => ({
  sendOrderCard: vi.fn(),
  sendOrderReceived: vi.fn(),
  sendTariffAlert: vi.fn(),
}));

import { claimVideo, linkMedia, startVideoUpload, storePhoto } from "@/lib/orders/media";
import { loadClientOption } from "@/lib/orders/options";
import { placeOrder, previewPrice } from "@/lib/orders/place-order";
import { loadClientLocations, saveOrderMessage } from "@/lib/orders/queries";
import { resolveClientContact } from "@/lib/telegram/contacts";
import { sendOrderCard, sendOrderReceived, sendTariffAlert } from "@/lib/telegram/order-messages";
import { reportPriceRequest } from "@/lib/telegram/order-price";
import { loadOrderForm, previewOrderPrice, startOrderVideoUpload, submitOptionOrder } from "./actions";

const CLIENT_TOKEN = "123456:client-test-token";
const SERVICE_TOKEN = "654321:service-test-token";
const OPTION_ID = "11111111-1111-4111-8111-111111111111";
const LOCATION_ID = "22222222-2222-4222-8222-222222222222";
const CONTACT = {
  id: "contact-1",
  name: "Анна",
  phone: "+420777000111",
  email: "a@example.test",
  clientId: "client-1",
  clientName: "Клиент А",
  paymentMethod: "invoice",
};
const ORDERING_CONTACT = {
  id: "contact-1",
  name: "Анна",
  phone: "+420777000111",
  clientId: "client-1",
  clientName: "Клиент А",
  paymentMethod: "invoice",
};
const PLACED = {
  id: "order-1",
  number: 12,
  optionName: "Доставка по городу",
  clientName: "Клиент А",
  contactName: "Анна",
  contactPhone: "+420777000111",
  summary: [],
  slotLabel: "Экспресс",
  total: 220,
  buyoutFee: null,
  buyout: null,
  paymentMethod: "invoice",
};

const initData = (token = CLIENT_TOKEN) =>
  signInitData(
    { auth_date: String(Math.floor(Date.now() / 1000) - 60), user: JSON.stringify({ id: 42, first_name: "Анна" }) },
    token,
  );

function option(formDefaults: Json = {}, tariffParams: Json = { default: {} }) {
  return {
    id: OPTION_ID,
    name: "Доставка по городу",
    formKind: "city_delivery",
    tariffKind: "slot_table",
    tariffParams,
    formDefaults,
  };
}

function orderForm(fields: Record<string, string | Blob> = {}, data = initData()): FormData {
  const form = new FormData();
  form.set("initData", data);
  form.set("clientOptionId", OPTION_ID);
  form.set("pickupAddress", "Brno, Česká 1");
  form.set("deliveryAddress", "Brno, Veveří 2");
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

async function runAfter() {
  for (const fn of afterCallbacks.splice(0)) await fn();
}

beforeEach(() => {
  vi.stubEnv("TELEGRAM_CLIENT_BOT_TOKEN", CLIENT_TOKEN);
  vi.mocked(resolveClientContact).mockResolvedValue({ ok: true, contact: CONTACT });
  vi.mocked(loadClientOption).mockResolvedValue(option());
  vi.mocked(loadClientLocations).mockResolvedValue([{ id: LOCATION_ID, name: "Склад", address: "Brno, Skladová 1", isPickup: true, isDropoff: false }]);
  vi.mocked(placeOrder).mockResolvedValue({ ok: true, order: PLACED });
  vi.mocked(sendOrderCard).mockResolvedValue({ chatId: -100, messageId: 55 });
  vi.mocked(sendOrderReceived).mockResolvedValue();
  vi.mocked(sendTariffAlert).mockResolvedValue();
  vi.mocked(saveOrderMessage).mockResolvedValue();
  vi.mocked(claimVideo).mockResolvedValue(true);
  vi.mocked(linkMedia).mockResolvedValue();
  vi.mocked(storePhoto).mockResolvedValue();
  vi.mocked(reportPriceRequest).mockResolvedValue("sent");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  afterCallbacks.length = 0;
});

describe("authorization, shared by every action", () => {
  it.each([
    ["no initData", ""],
    ["something that is not initData", "user=%7B%22id%22%3A42%7D"],
    ["data signed by the service bot", initData(SERVICE_TOKEN)],
  ])("refuses %s without touching the database", async (_name, data) => {
    expect(await loadOrderForm(data, OPTION_ID)).toEqual({ status: "error", code: "unauthorized" });
    expect(await submitOptionOrder(orderForm({}, data))).toEqual({ status: "error", code: "unauthorized" });
    expect(resolveClientContact).not.toHaveBeenCalled();
    expect(placeOrder).not.toHaveBeenCalled();
  });

  it("refuses tampered data", async () => {
    const params = new URLSearchParams(initData());
    params.set("user", JSON.stringify({ id: 43, first_name: "Чужой" }));
    expect(await loadOrderForm(params.toString(), OPTION_ID)).toEqual({ status: "error", code: "unauthorized" });
  });

  it.each(["not_linked", "client_inactive"] as const)("passes on %s", async (code) => {
    vi.mocked(resolveClientContact).mockResolvedValue({ ok: false, code });
    expect(await loadOrderForm(initData(), OPTION_ID)).toEqual({ status: "error", code });
    expect(await submitOptionOrder(orderForm())).toEqual({ status: "error", code });
  });

  it("reports a missing bot token and a database failure as server errors", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("TELEGRAM_CLIENT_BOT_TOKEN", "");
    expect(await loadOrderForm(initData(), OPTION_ID)).toEqual({ status: "error", code: "server_error" });

    vi.stubEnv("TELEGRAM_CLIENT_BOT_TOKEN", CLIENT_TOKEN);
    vi.mocked(resolveClientContact).mockRejectedValue(new Error("db down"));
    expect(await submitOptionOrder(orderForm())).toEqual({ status: "error", code: "server_error" });
    error.mockRestore();
  });
});

describe("loadOrderForm", () => {
  it("returns what the form needs", async () => {
    vi.mocked(loadClientOption).mockResolvedValue(option({ pickupLocationId: LOCATION_ID }));
    expect(await loadOrderForm(initData(), OPTION_ID)).toEqual({
      status: "ok",
      form: {
        clientName: "Клиент А",
        optionName: "Доставка по городу",
        formKind: "city_delivery",
        paymentMethod: "invoice",
        locations: [{ id: LOCATION_ID, name: "Склад", address: "Brno, Skladová 1", isPickup: true, isDropoff: false }],
        defaults: { pickupLocationId: LOCATION_ID },
        buyout: null,
      },
    });
    expect(loadClientOption).toHaveBeenCalledWith(expect.anything(), "client-1", OPTION_ID);
  });

  it("tells the form the buyout fee and limit of the client's tariff", async () => {
    const tariff = { default: {}, extras: { buyoutFee: 50, buyoutLimit: 3000 } };
    vi.mocked(loadClientOption).mockResolvedValue(option({}, tariff));
    const state = await loadOrderForm(initData(), OPTION_ID);
    expect(state.status === "ok" && state.form.buyout).toEqual({ fee: 50, limit: 3000 });
  });

  it("gives the points the roles they have in this service and keeps the roles out of the defaults", async () => {
    vi.mocked(loadClientOption).mockResolvedValue(
      option({ points: { pickup: [], delivery: [LOCATION_ID] }, deliveryLocationId: LOCATION_ID }),
    );
    const state = await loadOrderForm(initData(), OPTION_ID);
    expect(state.status === "ok" && state.form.locations).toEqual([
      { id: LOCATION_ID, name: "Склад", address: "Brno, Skladová 1", isPickup: false, isDropoff: true },
    ]);
    expect(state.status === "ok" && state.form.defaults).toEqual({ deliveryLocationId: LOCATION_ID });
  });

  it("keeps a default «Куда» only if it is the client's drop-off point", async () => {
    const DEPOT_ID = "55555555-5555-4555-8555-555555555555";
    vi.mocked(loadClientLocations).mockResolvedValue([
      { id: LOCATION_ID, name: "Склад", address: "Brno, Skladová 1", isPickup: true, isDropoff: false },
      { id: DEPOT_ID, name: "Депо", address: "Brno, Depo 5", isPickup: false, isDropoff: true },
    ]);
    vi.mocked(loadClientOption).mockResolvedValue(option({ deliveryLocationId: DEPOT_ID }));
    const kept = await loadOrderForm(initData(), OPTION_ID);
    expect(kept.status === "ok" && kept.form.defaults).toEqual({ deliveryLocationId: DEPOT_ID });

    vi.mocked(loadClientOption).mockResolvedValue(option({ deliveryLocationId: LOCATION_ID }));
    const dropped = await loadOrderForm(initData(), OPTION_ID);
    expect(dropped.status === "ok" && dropped.form.defaults).toEqual({});
  });

  it("drops a default point that is not the client's", async () => {
    vi.mocked(loadClientOption).mockResolvedValue(option({ pickupLocationId: "44444444-4444-4444-8444-444444444444" }));
    const state = await loadOrderForm(initData(), OPTION_ID);
    expect(state.status === "ok" && state.form.defaults).toEqual({});
  });

  it("drops a default point that is only a drop-off point", async () => {
    vi.mocked(loadClientOption).mockResolvedValue(option({ pickupLocationId: LOCATION_ID }));
    vi.mocked(loadClientLocations).mockResolvedValue([
      { id: LOCATION_ID, name: "Депо", address: "Brno, Depo 5", isPickup: false, isDropoff: true },
    ]);
    const state = await loadOrderForm(initData(), OPTION_ID);
    expect(state.status === "ok" && state.form.defaults).toEqual({});
  });

  it("ignores broken defaults instead of failing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(loadClientOption).mockResolvedValue(option({ pickup_location: "x" }));
    const state = await loadOrderForm(initData(), OPTION_ID);
    expect(state.status === "ok" && state.form.defaults).toEqual({});
    warn.mockRestore();
  });

  it("refuses an option the client cannot order", async () => {
    vi.mocked(loadClientOption).mockResolvedValue(null);
    expect(await loadOrderForm(initData(), OPTION_ID)).toEqual({ status: "error", code: "option_unavailable" });
  });
});

describe("previewOrderPrice", () => {
  it("passes the inputs and the verified contact", async () => {
    vi.mocked(previewPrice).mockResolvedValue({ ok: true, total: 270, slotLabel: "Экспресс", buyoutFee: 50 });
    expect(
      await previewOrderPrice(initData(), OPTION_ID, {
        deliveryMode: "at",
        deliveryAt: "2026-11-05T14:30",
        pickupLocationId: LOCATION_ID,
        buyout: true,
      }),
    ).toEqual({ status: "ok", total: 270, slotLabel: "Экспресс", buyoutFee: 50 });
    expect(previewPrice).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        contact: ORDERING_CONTACT,
        clientOptionId: OPTION_ID,
        deliveryMode: "at",
        deliveryAt: "2026-11-05T14:30",
        pickupLocationId: LOCATION_ID,
        buyout: true,
      }),
    );
  });

  it("passes on the error code", async () => {
    vi.mocked(previewPrice).mockResolvedValue({ ok: false, code: "slot_outside_hours" });
    expect(
      await previewOrderPrice(initData(), OPTION_ID, { deliveryMode: "asap", deliveryAt: "", pickupLocationId: "", buyout: false }),
    ).toEqual({
      status: "error",
      code: "slot_outside_hours",
    });
  });
});

describe("submitOptionOrder", () => {
  it("places the order with the form fields only and the verified contact", async () => {
    expect(await submitOptionOrder(orderForm({ comment: "Этаж 3" }))).toEqual({ status: "ok", number: 12, total: 220 });
    expect(placeOrder).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        contact: ORDERING_CONTACT,
        clientOptionId: OPTION_ID,
        createdVia: "bot",
        rawForm: { pickupAddress: "Brno, Česká 1", deliveryAddress: "Brno, Veveří 2", comment: "Этаж 3" },
      }),
    );
  });

  it("then posts the card, saves where it is and tells the client", async () => {
    await submitOptionOrder(orderForm());
    expect(sendOrderCard).not.toHaveBeenCalled();
    await runAfter();
    expect(sendOrderCard).toHaveBeenCalledWith(PLACED, undefined);
    expect(saveOrderMessage).toHaveBeenCalledWith(expect.anything(), "order-1", -100, 55);
    expect(sendOrderReceived).toHaveBeenCalledWith(42, 12);
  });

  it("still tells the client when the card fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(sendOrderCard).mockRejectedValue(new Error("telegram down"));
    await submitOptionOrder(orderForm());
    await runAfter();
    expect(saveOrderMessage).not.toHaveBeenCalled();
    expect(sendOrderReceived).toHaveBeenCalledWith(42, 12);
    error.mockRestore();
  });

  it("passes a valid photo to the card", async () => {
    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])], "a.jpg", { type: "image/jpeg" });
    await submitOptionOrder(orderForm({ photo: jpeg }));
    await runAfter();
    expect(sendOrderCard).toHaveBeenCalledWith(PLACED, { bytes: expect.any(Uint8Array), type: "image/jpeg" });
  });

  it("refuses a file that is not a photo before placing the order", async () => {
    const text = new File(["hello"], "a.jpg", { type: "image/jpeg" });
    expect(await submitOptionOrder(orderForm({ photo: text }))).toEqual({
      status: "error",
      code: "validation",
      fieldErrors: { photo: "invalid" },
    });
    expect(placeOrder).not.toHaveBeenCalled();
  });

  it("passes on field errors", async () => {
    vi.mocked(placeOrder).mockResolvedValue({ ok: false, code: "validation", fieldErrors: { deliveryAddress: "required" } });
    expect(await submitOptionOrder(orderForm())).toEqual({
      status: "error",
      code: "validation",
      fieldErrors: { deliveryAddress: "required" },
    });
    await runAfter();
    expect(sendOrderCard).not.toHaveBeenCalled();
  });

  it("alerts the admin about a broken tariff and tells the client", async () => {
    vi.mocked(placeOrder).mockResolvedValue({ ok: false, code: "tariff_invalid", optionName: "Доставка по городу" });
    expect(await submitOptionOrder(orderForm())).toEqual({ status: "error", code: "tariff_invalid", fieldErrors: undefined });
    await runAfter();
    expect(sendTariffAlert).toHaveBeenCalledWith("Клиент А", "Доставка по городу");
    expect(sendOrderCard).not.toHaveBeenCalled();
  });
});

describe("submitOptionOrder: a task at a negotiated price (P-62)", () => {
  const MEDIA_ID = "44444444-4444-4444-8444-444444444444";
  const NEGOTIATED = { ...PLACED, number: 30, optionName: "Задача", slotLabel: "—", total: null };
  const jpeg = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])], "a.jpg", { type: "image/jpeg" });

  beforeEach(() => {
    vi.mocked(placeOrder).mockResolvedValue({ ok: true, order: NEGOTIATED });
  });

  it("answers without a price and keeps the order away from the group", async () => {
    expect(await submitOptionOrder(orderForm())).toEqual({ status: "ok", number: 30, total: null });
    await runAfter();
    expect(sendOrderCard).not.toHaveBeenCalled();
  });

  it("asks the admins for the price and tells the client the manager sets it", async () => {
    await submitOptionOrder(orderForm());
    expect(reportPriceRequest).not.toHaveBeenCalled();
    await runAfter();
    expect(reportPriceRequest).toHaveBeenCalledWith(expect.anything(), "order-1");
    expect(sendOrderReceived).toHaveBeenCalledWith(42, 30, { negotiated: true });
  });

  it("stores the photo before the price request, so the admins get its link", async () => {
    const order: string[] = [];
    vi.mocked(storePhoto).mockImplementation(async () => void order.push("photo"));
    vi.mocked(reportPriceRequest).mockImplementation(async () => (order.push("request"), "sent"));
    await submitOptionOrder(orderForm({ photo: jpeg() }));
    await runAfter();
    expect(storePhoto).toHaveBeenCalledWith(expect.anything(), "contact-1", "order-1", { bytes: expect.any(Uint8Array), type: "image/jpeg" });
    expect(order).toEqual(["photo", "request"]);
  });

  it("still asks for the price when the photo is not stored", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(storePhoto).mockRejectedValue(new Error("storage down"));
    await submitOptionOrder(orderForm({ photo: jpeg() }));
    await runAfter();
    expect(reportPriceRequest).toHaveBeenCalled();
    expect(sendOrderReceived).toHaveBeenCalledWith(42, 30, { negotiated: true });
    error.mockRestore();
  });

  it("checks the uploaded video, keeps its id out of the form and attaches it to the order", async () => {
    await submitOptionOrder(orderForm({ videoId: MEDIA_ID }));
    expect(claimVideo).toHaveBeenCalledWith(expect.anything(), "contact-1", MEDIA_ID, expect.any(Date));
    expect(vi.mocked(placeOrder).mock.calls[0][1].rawForm).not.toHaveProperty("videoId");
    expect(linkMedia).toHaveBeenCalledWith(expect.anything(), MEDIA_ID, "order-1");
  });

  it("refuses a video that is not uploaded or not the contact's before placing the order", async () => {
    vi.mocked(claimVideo).mockResolvedValue(false);
    expect(await submitOptionOrder(orderForm({ videoId: MEDIA_ID }))).toEqual({
      status: "error",
      code: "validation",
      fieldErrors: { video: "not_found" },
    });
    expect(placeOrder).not.toHaveBeenCalled();
  });

  it("does not look for a video the form did not send", async () => {
    await submitOptionOrder(orderForm());
    expect(claimVideo).not.toHaveBeenCalled();
    expect(linkMedia).not.toHaveBeenCalled();
  });
});

describe("startOrderVideoUpload", () => {
  const task = () => ({ ...option(), name: "Задача", formKind: "task", tariffKind: "quote", tariffParams: {} });
  const VIDEO = { type: "video/mp4", size: 1000 };

  it("gives the verified contact a link to upload a video of a task", async () => {
    vi.mocked(loadClientOption).mockResolvedValue(task());
    vi.mocked(startVideoUpload).mockResolvedValue({ ok: true, mediaId: "m1", uploadUrl: "https://upload" });
    expect(await startOrderVideoUpload(initData(), OPTION_ID, VIDEO)).toEqual({
      status: "ok",
      mediaId: "m1",
      uploadUrl: "https://upload",
    });
    expect(loadClientOption).toHaveBeenCalledWith(expect.anything(), "client-1", OPTION_ID);
    expect(startVideoUpload).toHaveBeenCalledWith(expect.anything(), "contact-1", VIDEO, expect.any(Date));
  });

  it("refuses a form without a video", async () => {
    expect(await startOrderVideoUpload(initData(), OPTION_ID, VIDEO)).toEqual({ status: "error", code: "option_unavailable" });
    expect(startVideoUpload).not.toHaveBeenCalled();
  });

  it("passes on the file problems", async () => {
    vi.mocked(loadClientOption).mockResolvedValue(task());
    vi.mocked(startVideoUpload).mockResolvedValue({ ok: false, code: "too_large" });
    expect(await startOrderVideoUpload(initData(), OPTION_ID, VIDEO)).toEqual({ status: "error", code: "too_large" });
  });

  it("refuses an outsider and reads only the type and the size", async () => {
    expect(await startOrderVideoUpload(initData(SERVICE_TOKEN), OPTION_ID, VIDEO)).toEqual({
      status: "error",
      code: "unauthorized",
    });
    vi.mocked(loadClientOption).mockResolvedValue(task());
    vi.mocked(startVideoUpload).mockResolvedValue({ ok: false, code: "invalid" });
    await startOrderVideoUpload(initData(), OPTION_ID, { type: 5, size: "big", extra: 1 } as never);
    expect(startVideoUpload).toHaveBeenCalledWith(expect.anything(), "contact-1", { type: "", size: 0 }, expect.any(Date));
  });

  it("reports a failure as a server error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(loadClientOption).mockResolvedValue(task());
    vi.mocked(startVideoUpload).mockRejectedValue(new Error("storage down"));
    expect(await startOrderVideoUpload(initData(), OPTION_ID, VIDEO)).toEqual({ status: "error", code: "server_error" });
    error.mockRestore();
  });
});
