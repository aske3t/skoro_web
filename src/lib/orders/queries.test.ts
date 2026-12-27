import { describe, expect, it } from "vitest";
import { argsOf, fail, fakeSupabase, hasCall, ok } from "@/test-utils/fake-supabase";
import { listRecentOrders, loadClientLocations, saveOrderMessage } from "./queries";

describe("loadClientLocations", () => {
  it("reads only the client's points, with their kind", async () => {
    const rows = [
      { id: "p1", name: "Склад", address: "Brno", is_pickup: true, is_dropoff: false },
      { id: "p2", name: "Депо", address: "Brno 5", is_pickup: false, is_dropoff: true },
    ];
    const { db, queries } = fakeSupabase([ok(rows)]);
    expect(await loadClientLocations(db, "client-1")).toEqual([
      { id: "p1", name: "Склад", address: "Brno", isPickup: true, isDropoff: false },
      { id: "p2", name: "Депо", address: "Brno 5", isPickup: false, isDropoff: true },
    ]);
    expect(hasCall(queries[0], "eq", "client_id", "client-1")).toBe(true);
  });

  it("skips disabled points: they are not offered and an order with one is refused", async () => {
    const { db, queries } = fakeSupabase([ok([])]);
    await loadClientLocations(db, "client-1");
    expect(hasCall(queries[0], "eq", "active", true)).toBe(true);
  });

  it("throws on a database error", async () => {
    await expect(loadClientLocations(fakeSupabase([fail()]).db, "client-1")).rejects.toBeTruthy();
  });
});

describe("saveOrderMessage", () => {
  it("stores where the card is", async () => {
    const { db, queries } = fakeSupabase([ok(null)]);
    await saveOrderMessage(db, "order-1", -100, 55);
    expect(argsOf(queries[0], "update")).toEqual([{ tg_chat_id: -100, tg_message_id: 55 }]);
    expect(hasCall(queries[0], "eq", "id", "order-1")).toBe(true);
  });

  it("throws on a database error", async () => {
    await expect(saveOrderMessage(fakeSupabase([fail()]).db, "order-1", -100, 55)).rejects.toBeTruthy();
  });
});

describe("listRecentOrders", () => {
  it("lists the newest orders of the client with the option name", async () => {
    const { db, queries } = fakeSupabase([
      ok([
        {
          id: "r12",
          number: 12,
          scheduled_for: null,
          status: "new",
          price: 220,
          client_options: { custom_name: null, service_options: { name: "Доставка по городу" } },
          delivery_slots: { slug: "express" },
        },
        {
          id: "r11",
          number: 11,
          scheduled_for: "2026-07-15T10:05:00Z",
          status: "delivered",
          price: 170,
          client_options: { custom_name: "Своя доставка", service_options: { name: "Доставка по городу" } },
          delivery_slots: { slug: "slot_3h" },
        },
        {
          id: "r10",
          number: 10,
          scheduled_for: null,
          status: "new",
          price: null,
          price_state: "awaiting_confirmation",
          price_offered: 450,
          client_options: null,
          delivery_slots: null,
        },
      ]),
    ]);
    const fixed = { priceState: "fixed", priceOffered: null };
    expect(await listRecentOrders(db, "client-1")).toEqual([
      { id: "r12", number: 12, optionName: "Доставка по городу", scheduledFor: null, status: "new", price: 220, slotSlug: "express", ...fixed },
      {
        id: "r11",
        number: 11,
        optionName: "Своя доставка",
        scheduledFor: "2026-07-15T10:05:00Z",
        status: "delivered",
        price: 170,
        slotSlug: "slot_3h",
        ...fixed,
      },
      {
        id: "r10",
        number: 10,
        optionName: null,
        scheduledFor: null,
        status: "new",
        price: null,
        slotSlug: null,
        priceState: "awaiting_confirmation",
        priceOffered: 450,
      },
    ]);
    expect(hasCall(queries[0], "eq", "client_id", "client-1")).toBe(true);
    expect(argsOf(queries[0], "order")).toEqual(["created_at", { ascending: false }]);
    expect(argsOf(queries[0], "limit")).toEqual([10]);
  });

  it("throws on a database error", async () => {
    await expect(listRecentOrders(fakeSupabase([fail()]).db, "client-1")).rejects.toBeTruthy();
  });
});
