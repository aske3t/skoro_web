import { describe, expect, it, vi } from "vitest";
import { argsOf, fail, fakeSupabase, hasCall, ok } from "@/test-utils/fake-supabase";
import { FIXED_PRICE_DEAL } from "./price-state";
import { applyOrderAction, eventOfAction, eventOfStatus, loadOrderView, ORDER_ACTIONS } from "./status";

const ORDER_ID = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-11-05T13:00:00Z");
const ACTOR = { telegramId: 100, name: "Админ" };

describe("events", () => {
  it("map actions and statuses to the client event", () => {
    expect(ORDER_ACTIONS.map(eventOfAction)).toEqual(["accepted", "delivered", "cancelled"]);
    expect(eventOfStatus("new")).toBeNull();
    expect(eventOfStatus("in_progress")).toBe("accepted");
    expect(eventOfStatus("delivered")).toBe("delivered");
    expect(eventOfStatus("cancelled")).toBe("cancelled");
  });
});

describe("applyOrderAction", () => {
  it.each([
    [
      "accept",
      ["new"],
      { status: "in_progress", accepted_at: NOW.toISOString(), accepted_by_tg_id: 100, accepted_by_name: "Админ" },
    ],
    ["deliver", ["in_progress"], { status: "delivered", delivered_at: NOW.toISOString() }],
    ["cancel", ["new", "in_progress"], { status: "cancelled", cancelled_at: NOW.toISOString(), cancelled_by: "admin" }],
  ] as const)("%s moves the order only from %j", async (action, from, stamps) => {
    const { db, queries } = fakeSupabase([ok({ id: ORDER_ID })]);
    expect(await applyOrderAction(db, { orderId: ORDER_ID, action, actor: ACTOR, now: NOW })).toEqual({ code: "ok" });

    expect(argsOf(queries[0], "update")).toEqual([{ ...stamps, handled_by_tg_id: 100, handled_by_name: "Админ" }]);
    expect(hasCall(queries[0], "eq", "id", ORDER_ID)).toBe(true);
    expect(argsOf(queries[0], "in")).toEqual(["status", from]);
    expect(queries[0].some(([method, column]) => method === "eq" && column === "accepted_by_tg_id")).toBe(false);
  });

  it("limits delivery to the courier who accepted when asked", async () => {
    const { db, queries } = fakeSupabase([ok({ id: ORDER_ID })]);
    await applyOrderAction(db, { orderId: ORDER_ID, action: "deliver", actor: ACTOR, now: NOW, onlyAcceptedBy: 300 });
    expect(hasCall(queries[0], "eq", "accepted_by_tg_id", 300)).toBe(true);
  });

  it("reports who already handled and who accepted the order", async () => {
    const { db } = fakeSupabase([ok(null), ok({ status: "in_progress", handled_by_name: "Анна", accepted_by_name: "Иван" })]);
    expect(await applyOrderAction(db, { orderId: ORDER_ID, action: "accept", actor: ACTOR, now: NOW })).toEqual({
      code: "already_handled",
      status: "in_progress",
      handledByName: "Анна",
      acceptedByName: "Иван",
    });
  });

  it("reports an unknown order", async () => {
    const { db } = fakeSupabase([ok(null), ok(null)]);
    expect(await applyOrderAction(db, { orderId: ORDER_ID, action: "deliver", actor: ACTOR, now: NOW })).toEqual({
      code: "not_found",
    });
  });

  it("reports database errors", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await applyOrderAction(fakeSupabase([fail()]).db, { orderId: ORDER_ID, action: "accept", actor: ACTOR, now: NOW })).toEqual({
      code: "error",
    });
    expect(
      await applyOrderAction(fakeSupabase([ok(null), fail()]).db, { orderId: ORDER_ID, action: "accept", actor: ACTOR, now: NOW }),
    ).toEqual({ code: "error" });
    error.mockRestore();
  });
});

describe("loadOrderView", () => {
  const formData = {
    pickupLocationId: "22222222-2222-4222-8222-222222222222",
    pickupAddress: null,
    deliveryAddress: "Brno, Veveří 2",
    recipientName: "Иван",
    recipientPhone: "+420777123456",
    deliveryAt: "2026-11-05T13:30:00.000Z",
    comment: null,
    pickupLocation: { id: "22222222-2222-4222-8222-222222222222", name: "Склад", address: "Brno, Skladová 1" },
    slot: { slug: "slot_3h", label: "За 3 часа" },
    paymentMethod: "invoice",
  };
  const row = (overrides: Record<string, unknown> = {}) => ({
    id: ORDER_ID,
    number: 12,
    status: "in_progress",
    price: 170,
    form_data: formData,
    from_address: "Brno, Skladová 1",
    to_address: "Brno, Veveří 2",
    scheduled_for: "2026-11-05T13:30:00Z",
    accepted_at: "2026-11-05T13:05:00Z",
    delivered_at: null,
    cancelled_at: null,
    cancelled_by: null,
    handled_by_name: "Анна",
    accepted_by_tg_id: 300,
    accepted_by_name: "Иван",
    escalated_at: null,
    tg_chat_id: -100,
    tg_message_id: 55,
    order_declines: [
      { courier_tg_id: 401, courier_name: "Пётр", reason: null, created_at: "2026-11-05T13:04:00Z" },
      { courier_tg_id: 400, courier_name: "Ольга", reason: "далеко", created_at: "2026-11-05T13:02:00Z" },
    ],
    clients: { name: "Клиент А" },
    client_contacts: { name: "Борис", phone: "+420777000111", email: "b@example.test", telegram_user_id: 42 },
    client_options: { custom_name: null, service_options: { name: "Доставка по городу", form_kind: "city_delivery" } },
    ...overrides,
  });

  it("rebuilds the card data from the order and its form snapshot", async () => {
    const { db, queries } = fakeSupabase([ok(row())]);
    expect(await loadOrderView(db, ORDER_ID)).toEqual({
      id: ORDER_ID,
      number: 12,
      optionName: "Доставка по городу",
      clientName: "Клиент А",
      contactName: "Борис",
      contactPhone: "+420777000111",
      summary: [
        { field: "pickup", label: "Откуда", value: "Склад, Brno, Skladová 1" },
        { field: "deliveryAddress", label: "Куда", value: "Brno, Veveří 2" },
        { field: "deliveryTime", label: "Когда доставить", value: "05.11.2026, 14:30" },
        { field: "recipientName", label: "Имя получателя", value: "Иван" },
        { field: "recipientPhone", label: "Телефон получателя", value: "+420777123456" },
      ],
      slotLabel: "За 3 часа",
      total: 170,
      buyoutFee: null,
      buyout: null,
      paymentMethod: "invoice",
      status: "in_progress",
      acceptedAt: "2026-11-05T13:05:00Z",
      deliveredAt: null,
      cancelledAt: null,
      cancelledBy: null,
      handledByName: "Анна",
      contactTelegramId: 42,
      contactEmail: "b@example.test",
      fromAddress: "Brno, Skladová 1",
      toAddress: "Brno, Veveří 2",
      scheduledFor: "2026-11-05T13:30:00Z",
      acceptedByTgId: 300,
      acceptedByName: "Иван",
      escalatedAt: null,
      tgChatId: -100,
      tgMessageId: 55,
      declines: [
        { courierTgId: 400, courierName: "Ольга", reason: "далеко", createdAt: "2026-11-05T13:02:00Z" },
        { courierTgId: 401, courierName: "Пётр", reason: null, createdAt: "2026-11-05T13:04:00Z" },
      ],
      priceDeal: FIXED_PRICE_DEAL,
    });
    expect(hasCall(queries[0], "eq", "id", ORDER_ID)).toBe(true);
  });

  it("reads the negotiated price: who set it and who agreed", async () => {
    const deal = {
      price_state: "agreed",
      price: 450,
      price_offered: 450,
      price_note: "С ожиданием",
      price_set_by_tg_id: 100,
      price_set_at: "2026-11-05T13:10:00.000Z",
      price_confirmed_by: "admin",
      price_confirmed_by_tg_id: 101,
      price_confirmed_at: "2026-11-05T13:20:00.000Z",
    };
    const view = await loadOrderView(fakeSupabase([ok(row(deal))]).db, ORDER_ID);
    expect(view?.total).toBe(450);
    expect(view?.priceDeal).toEqual({
      state: "agreed",
      offered: 450,
      note: "С ожиданием",
      setByTgId: 100,
      setAt: "2026-11-05T13:10:00.000Z",
      confirmedBy: "admin",
      confirmedByTgId: 101,
      confirmedAt: "2026-11-05T13:20:00.000Z",
    });
  });

  it("names the drop-off point in a delivery to a depot", async () => {
    const depot = { id: "55555555-5555-4555-8555-555555555555", name: "Депо", address: "Brno, Depo 5" };
    const toDepot = {
      ...formData,
      deliveryLocationId: depot.id,
      deliveryAddress: null,
      deliveryLocation: depot,
    };
    const view = await loadOrderView(fakeSupabase([ok(row({ form_data: toDepot, to_address: depot.address }))]).db, ORDER_ID);
    expect(view?.summary.slice(0, 2)).toEqual([
      { field: "pickup", label: "Откуда", value: "Склад, Brno, Skladová 1" },
      { field: "deliveryAddress", label: "Куда", value: "Депо, Brno, Depo 5" },
    ]);
    expect(view?.toAddress).toBe("Brno, Depo 5");
  });

  it("reads the buyout from the snapshot and its fee from the price breakdown", async () => {
    const view = await loadOrderView(
      fakeSupabase([
        ok(
          row({
            price: 220,
            form_data: { ...formData, buyout: { amount: 1200, orderRef: "A-17" } },
            price_breakdown: { breakdown: [{ label: "За 3 часа", amount: 170 }, { label: "Выкуп", amount: 50, kind: "buyout_fee" }] },
          }),
        ),
      ]).db,
      ORDER_ID,
    );
    expect(view).toMatchObject({ total: 220, buyoutFee: 50, buyout: { amount: 1200, orderRef: "A-17" } });
    expect(view?.summary).toContainEqual({ field: "buyout", label: "💰 Выкуп", value: "1200 Kč, заказ №A-17" });
  });

  it("has no buyout fee in a broken or old price breakdown", async () => {
    for (const price_breakdown of [null, { broken: true }, { breakdown: [{ label: "X", amount: 1 }] }]) {
      const view = await loadOrderView(fakeSupabase([ok(row({ price_breakdown }))]).db, ORDER_ID);
      expect(view?.buyoutFee).toBeNull();
    }
  });

  it("prefers the client's own option name", async () => {
    const view = await loadOrderView(
      fakeSupabase([ok(row({ client_options: { custom_name: "Своя доставка", service_options: { name: "X", form_kind: "city_delivery" } } }))]).db,
      ORDER_ID,
    );
    expect(view?.optionName).toBe("Своя доставка");
  });

  it("falls back to the order columns when the snapshot cannot be read", async () => {
    const view = await loadOrderView(fakeSupabase([ok(row({ form_data: { broken: true } }))]).db, ORDER_ID);
    expect(view?.summary).toEqual([
      { field: "pickup", label: "Откуда", value: "Brno, Skladová 1" },
      { field: "deliveryAddress", label: "Куда", value: "Brno, Veveří 2" },
    ]);
    expect(view?.slotLabel).toBe("—");
    expect(view?.paymentMethod).toBe("—");
  });

  it("copes with a missing contact and option", async () => {
    const view = await loadOrderView(
      fakeSupabase([ok(row({ client_contacts: null, client_options: null, clients: null }))]).db,
      ORDER_ID,
    );
    expect(view).toMatchObject({ optionName: "Заказ", clientName: "—", contactName: "—", contactTelegramId: null });
  });

  it("returns null for an unknown order and throws on a database error", async () => {
    expect(await loadOrderView(fakeSupabase([ok(null)]).db, ORDER_ID)).toBeNull();
    await expect(loadOrderView(fakeSupabase([fail()]).db, ORDER_ID)).rejects.toBeTruthy();
  });
});
