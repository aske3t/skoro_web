import { describe, expect, it } from "vitest";
import { argsOf, fakeSupabase, hasCall, ok, fail } from "@/test-utils/fake-supabase";
import { cancelOrderByClient, checkClientCancel, clientCancelRule } from "./client-cancel";

const NOW = new Date("2026-12-15T12:00:00Z");
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();

describe("clientCancelRule", () => {
  it("allows a non-express order more than an hour ahead, new or accepted", () => {
    expect(clientCancelRule({ status: "new", scheduledFor: at(61), slotSlug: "slot_3h" }, NOW)).toBe("ok");
    expect(clientCancelRule({ status: "in_progress", scheduledFor: at(300), slotSlug: "slot_day" }, NOW)).toBe("ok");
  });

  it("never allows express or as soon as possible", () => {
    expect(clientCancelRule({ status: "new", scheduledFor: at(300), slotSlug: "express" }, NOW)).toBe("express");
    expect(clientCancelRule({ status: "new", scheduledFor: null, slotSlug: "slot_day" }, NOW)).toBe("express");
  });

  it("refuses an hour or less before delivery", () => {
    expect(clientCancelRule({ status: "new", scheduledFor: at(60), slotSlug: "slot_3h" }, NOW)).toBe("too_late");
    expect(clientCancelRule({ status: "new", scheduledFor: at(-5), slotSlug: "slot_3h" }, NOW)).toBe("too_late");
  });

  it("refuses a finished or cancelled order", () => {
    expect(clientCancelRule({ status: "delivered", scheduledFor: at(300), slotSlug: "slot_day" }, NOW)).toBe("closed");
    expect(clientCancelRule({ status: "cancelled", scheduledFor: at(300), slotSlug: "slot_day" }, NOW)).toBe("closed");
  });

  it("always allows a negotiated order before the price is agreed (ADR-0008 §6)", () => {
    for (const priceState of ["awaiting_price", "awaiting_confirmation"]) {
      expect(clientCancelRule({ status: "new", scheduledFor: null, slotSlug: null, priceState }, NOW)).toBe("ok");
      expect(clientCancelRule({ status: "new", scheduledFor: at(5), slotSlug: null, priceState }, NOW)).toBe("ok");
      expect(clientCancelRule({ status: "cancelled", scheduledFor: null, slotSlug: null, priceState }, NOW)).toBe("closed");
    }
    // После согласования — обычное правило.
    expect(clientCancelRule({ status: "new", scheduledFor: null, slotSlug: null, priceState: "agreed" }, NOW)).toBe("express");
  });
});

const row = (overrides = {}) => ({
  number: 21,
  status: "new",
  scheduled_for: at(120),
  delivery_slots: { slug: "slot_day" },
  ...overrides,
});

describe("checkClientCancel", () => {
  it("checks only the client's own order", async () => {
    const { db, queries } = fakeSupabase([ok(row())]);
    expect(await checkClientCancel(db, "client-1", "o1", NOW)).toEqual({ number: 21, rule: "ok", beforeAgreement: false });
    expect(hasCall(queries[0], "eq", "client_id", "client-1")).toBe(true);
    expect(await checkClientCancel(fakeSupabase([ok(null)]).db, "client-1", "o1", NOW)).toBeNull();
  });
});

describe("cancelOrderByClient", () => {
  it("cancels conditionally as the client", async () => {
    const { db, queries } = fakeSupabase([ok(row()), ok({ id: "o1" })]);
    expect(await cancelOrderByClient(db, { clientId: "client-1", orderId: "o1", now: NOW })).toEqual({ code: "ok", number: 21 });
    expect(argsOf(queries[1], "update")).toEqual([{ status: "cancelled", cancelled_at: NOW.toISOString(), cancelled_by: "client" }]);
    expect(argsOf(queries[1], "in")).toEqual(["status", ["new", "in_progress"]]);
    expect(hasCall(queries[1], "eq", "client_id", "client-1")).toBe(true);
  });

  it("cancels a negotiated order only while its price is still not agreed", async () => {
    const awaiting = row({ scheduled_for: null, delivery_slots: null, price_state: "awaiting_confirmation" });
    const { db, queries } = fakeSupabase([ok(awaiting), ok({ id: "o1" })]);
    expect(await cancelOrderByClient(db, { clientId: "client-1", orderId: "o1", now: NOW })).toEqual({ code: "ok", number: 21 });
    expect(queries[1]).toContainEqual(["in", "price_state", ["awaiting_price", "awaiting_confirmation"]]);
  });

  it("checks the usual rule again when the price got agreed meanwhile", async () => {
    const awaiting = row({ scheduled_for: null, delivery_slots: null, price_state: "awaiting_confirmation" });
    const agreed = { ...awaiting, price_state: "agreed" };
    const { db, queries } = fakeSupabase([ok(awaiting), ok(null), ok(agreed)]);
    expect(await cancelOrderByClient(db, { clientId: "client-1", orderId: "o1", now: NOW })).toEqual({ code: "forbidden", rule: "express" });
    expect(queries).toHaveLength(3);
  });

  it("does not touch an order the rule forbids", async () => {
    const { db, queries } = fakeSupabase([ok(row({ delivery_slots: { slug: "express" } }))]);
    expect(await cancelOrderByClient(db, { clientId: "client-1", orderId: "o1", now: NOW })).toEqual({ code: "forbidden", rule: "express" });
    expect(queries).toHaveLength(1);
  });

  it("reports a race lost to a courier as closed", async () => {
    expect(await cancelOrderByClient(fakeSupabase([ok(row()), ok(null)]).db, { clientId: "c", orderId: "o1", now: NOW })).toEqual({
      code: "forbidden",
      rule: "closed",
    });
  });

  it("reports an unknown order and throws on database errors", async () => {
    expect(await cancelOrderByClient(fakeSupabase([ok(null)]).db, { clientId: "c", orderId: "o1", now: NOW })).toEqual({ code: "not_found" });
    await expect(cancelOrderByClient(fakeSupabase([fail()]).db, { clientId: "c", orderId: "o1", now: NOW })).rejects.toBeTruthy();
  });
});
