import { describe, expect, it } from "vitest";
import { argsOf, fail, fakeSupabase, hasCall, ok } from "@/test-utils/fake-supabase";
import { cancelBeforeAgreement, confirmPrice, declinePrice, offerPrice, parsePriceOffer } from "./price";
import { offerStamp } from "./price-state";

const ORDER = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-12-27T12:00:00.000Z");
const ADMIN = { telegramId: 100, name: "Анна" };
const SET_AT = "2026-12-27T11:30:00.123+00:00";
const STAMP = Date.parse(SET_AT);

const deal = (over: Record<string, unknown> = {}) => ({
  number: 30,
  status: "new",
  price_state: "awaiting_confirmation",
  price: null,
  price_offered: 450,
  price_set_at: SET_AT,
  ...over,
});

describe("parsePriceOffer", () => {
  it("reads the price as typed, with a comma and thousands spaces", () => {
    expect(parsePriceOffer({ price: "450", note: "" })).toEqual({ ok: true, offer: { price: 450, note: null } });
    expect(parsePriceOffer({ price: " 1 250,50 ", note: "  С ожиданием " })).toEqual({
      ok: true,
      offer: { price: 1250.5, note: "С ожиданием" },
    });
  });

  it.each([
    [{ price: "" }, { price: "required" }],
    [{}, { price: "required" }],
    [{ price: "0" }, { price: "invalid" }],
    [{ price: "-5" }, { price: "invalid" }],
    [{ price: "12.345" }, { price: "invalid" }],
    [{ price: "1e3" }, { price: "invalid" }],
    [{ price: 450 }, { price: "required" }],
    [{ price: "450", note: "x".repeat(1001) }, { note: "too_long" }],
    [{ price: "450", note: 5 }, { note: "invalid" }],
  ])("rejects %j", (raw, fieldErrors) => {
    expect(parsePriceOffer(raw)).toEqual({ ok: false, fieldErrors });
  });

  it("rejects a non-object", () => {
    expect(parsePriceOffer(null)).toEqual({ ok: false, fieldErrors: { price: "required" } });
  });
});

describe("offerPrice", () => {
  const offer = { price: 450, note: "С ожиданием" };

  it("sets the price while the order waits for it or for the client", async () => {
    const { db, queries } = fakeSupabase([ok({ id: ORDER })]);
    expect(await offerPrice(db, { orderId: ORDER, offer, actor: ADMIN, now: NOW })).toEqual({ code: "ok", setAt: NOW.toISOString() });
    expect(argsOf(queries[0], "update")).toEqual([
      {
        price_state: "awaiting_confirmation",
        price_offered: 450,
        price_note: "С ожиданием",
        price_set_by_tg_id: 100,
        price_set_at: NOW.toISOString(),
      },
    ]);
    expect(hasCall(queries[0], "eq", "status", "new")).toBe(true);
    expect(queries[0]).toContainEqual(["in", "price_state", ["awaiting_price", "awaiting_confirmation"]]);
  });

  it("tells a closed order from a missing one", async () => {
    expect(await offerPrice(fakeSupabase([ok(null), ok({ id: ORDER })]).db, { orderId: ORDER, offer, actor: ADMIN, now: NOW })).toEqual({
      code: "closed",
    });
    expect(await offerPrice(fakeSupabase([ok(null), ok(null)]).db, { orderId: ORDER, offer, actor: ADMIN, now: NOW })).toEqual({
      code: "not_found",
    });
    await expect(offerPrice(fakeSupabase([fail()]).db, { orderId: ORDER, offer, actor: ADMIN, now: NOW })).rejects.toBeTruthy();
  });
});

describe("confirmPrice", () => {
  const client = { by: "client" as const, clientId: "client-1", telegramId: 42 };

  it("agrees the offered price for the client's own order", async () => {
    const { db, queries } = fakeSupabase([ok(deal()), ok({ id: ORDER })]);
    expect(await confirmPrice(db, { orderId: ORDER, offerAt: STAMP, decider: client, now: NOW })).toEqual({
      code: "ok",
      number: 30,
      price: 450,
    });
    expect(hasCall(queries[0], "eq", "client_id", "client-1")).toBe(true);
    expect(argsOf(queries[1], "update")).toEqual([
      {
        price_state: "agreed",
        price: 450,
        price_confirmed_by: "client",
        price_confirmed_by_tg_id: 42,
        price_confirmed_at: NOW.toISOString(),
      },
    ]);
    // Условия: та же цена (метка), ещё ждёт клиента, заказ новый, заказ клиента.
    expect(hasCall(queries[1], "eq", "price_set_at", SET_AT)).toBe(true);
    expect(hasCall(queries[1], "eq", "price_state", "awaiting_confirmation")).toBe(true);
    expect(hasCall(queries[1], "eq", "status", "new")).toBe(true);
    expect(hasCall(queries[1], "eq", "client_id", "client-1")).toBe(true);
  });

  it("lets an admin confirm for the client, with any client", async () => {
    const { db, queries } = fakeSupabase([ok(deal()), ok({ id: ORDER })]);
    const admin = { by: "admin" as const, telegramId: 100 };
    expect((await confirmPrice(db, { orderId: ORDER, offerAt: STAMP, decider: admin, now: NOW })).code).toBe("ok");
    expect(queries[0].some(([method, column]) => method === "eq" && column === "client_id")).toBe(false);
    expect(argsOf(queries[1], "update")?.[0]).toMatchObject({ price_confirmed_by: "admin", price_confirmed_by_tg_id: 100 });
  });

  it.each([
    ["an agreed price", deal({ price_state: "agreed", price: 450 }), { code: "already_agreed", number: 30, price: 450 }],
    ["an accepted order", deal({ status: "in_progress", price_state: "agreed", price: 450 }), { code: "already_agreed", number: 30, price: 450 }],
    ["a cancelled order", deal({ status: "cancelled" }), { code: "closed", number: 30 }],
    ["an order without a price yet", deal({ price_state: "awaiting_price", price_offered: null, price_set_at: null }), { code: "closed", number: 30 }],
    ["a changed price", deal({ price_set_at: "2026-12-27T11:45:00+00:00", price_offered: 500 }), { code: "stale", number: 30 }],
  ])("does not touch %s", async (_what, row, result) => {
    const { db, queries } = fakeSupabase([ok(row)]);
    expect(await confirmPrice(db, { orderId: ORDER, offerAt: STAMP, decider: client, now: NOW })).toEqual(result);
    expect(queries).toHaveLength(1);
  });

  it("answers not_found to another company's order", async () => {
    expect(await confirmPrice(fakeSupabase([ok(null)]).db, { orderId: ORDER, offerAt: STAMP, decider: client, now: NOW })).toEqual({
      code: "not_found",
    });
  });

  it("explains a lost race by what happened meanwhile", async () => {
    const changed = deal({ price_set_at: "2026-12-27T11:59:00+00:00", price_offered: 500 });
    const { db } = fakeSupabase([ok(deal()), ok(null), ok(changed)]);
    expect(await confirmPrice(db, { orderId: ORDER, offerAt: STAMP, decider: client, now: NOW })).toEqual({ code: "stale", number: 30 });

    const agreed = deal({ price_state: "agreed", price: 450 });
    const second = fakeSupabase([ok(deal()), ok(null), ok(agreed)]);
    expect((await confirmPrice(second.db, { orderId: ORDER, offerAt: STAMP, decider: client, now: NOW })).code).toBe("already_agreed");
  });
});

describe("declinePrice", () => {
  const input = { orderId: ORDER, offerAt: STAMP, clientId: "client-1", telegramId: 42, now: NOW };

  it("cancels the order as the client, only for the offer on the button", async () => {
    const { db, queries } = fakeSupabase([ok(deal()), ok({ id: ORDER })]);
    expect(await declinePrice(db, input)).toEqual({ code: "ok", number: 30, price: 450 });
    expect(argsOf(queries[1], "update")).toEqual([{ status: "cancelled", cancelled_at: NOW.toISOString(), cancelled_by: "client" }]);
    expect(hasCall(queries[1], "eq", "price_set_at", SET_AT)).toBe(true);
    expect(hasCall(queries[1], "eq", "client_id", "client-1")).toBe(true);
  });

  it("does not cancel an agreed or re-priced order", async () => {
    expect((await declinePrice(fakeSupabase([ok(deal({ price_state: "agreed", price: 450 }))]).db, input)).code).toBe("already_agreed");
    expect((await declinePrice(fakeSupabase([ok(deal({ price_set_at: "2026-12-27T11:59:00+00:00" }))]).db, input)).code).toBe("stale");
  });
});

describe("cancelBeforeAgreement", () => {
  it("cancels as an admin only before the price is agreed", async () => {
    const { db, queries } = fakeSupabase([ok({ id: ORDER })]);
    expect(await cancelBeforeAgreement(db, { orderId: ORDER, actor: ADMIN, now: NOW })).toEqual({ code: "ok" });
    expect(argsOf(queries[0], "update")).toEqual([
      { status: "cancelled", cancelled_at: NOW.toISOString(), cancelled_by: "admin", handled_by_tg_id: 100, handled_by_name: "Анна" },
    ]);
    expect(queries[0]).toContainEqual(["in", "price_state", ["awaiting_price", "awaiting_confirmation"]]);
    expect(await cancelBeforeAgreement(fakeSupabase([ok(null), ok({ id: ORDER })]).db, { orderId: ORDER, actor: ADMIN, now: NOW })).toEqual({
      code: "closed",
    });
  });
});

describe("offerStamp", () => {
  it("reads the milliseconds of the offer", () => {
    expect(offerStamp(SET_AT)).toBe(Date.parse("2026-12-27T11:30:00.123Z"));
    expect(offerStamp(null)).toBeNull();
    expect(offerStamp("not a date")).toBeNull();
  });
});
