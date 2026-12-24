import { describe, expect, it } from "vitest";
import { argsOf, fail, fakeSupabase, hasCall, ok } from "@/test-utils/fake-supabase";
import {
  cutoff,
  findDeclinesWithoutReason,
  findEscalationsToReport,
  findOrdersToEscalate,
  findOrdersWithoutCard,
  findPriceRequestsToSend,
  markEscalated,
  SWEEP_LIMIT,
} from "./sweep";

const NOW = new Date("2026-12-15T12:00:00Z");

describe("cutoff", () => {
  it("goes back by the given age", () => {
    expect(cutoff(NOW, 60_000)).toBe("2026-12-15T11:59:00.000Z");
  });
});

describe("findOrdersWithoutCard", () => {
  it("finds new option orders without a card, older than a minute, oldest first", async () => {
    const { db, queries } = fakeSupabase([ok([{ id: "o1" }, { id: "o2" }])]);
    expect(await findOrdersWithoutCard(db, NOW)).toEqual(["o1", "o2"]);

    const calls = queries[0];
    expect(hasCall(calls, "eq", "status", "new")).toBe(true);
    expect(hasCall(calls, "is", "tg_message_id", null)).toBe(true);
    // Старые заказы кабинета (`created_via` пуст) карточек не имеют и не досылаются.
    expect(hasCall(calls, "not", "created_via", "is", null)).toBe(true);
    // Заказ без цены ждёт менеджера и клиента (договорная цена, ADR-0008 §6): курьерам его не слать.
    expect(hasCall(calls, "not", "price", "is", null)).toBe(true);
    expect(argsOf(calls, "lt")).toEqual(["created_at", "2026-12-15T11:59:00.000Z"]);
    expect(argsOf(calls, "gt")).toEqual(["created_at", "2026-12-14T12:00:00.000Z"]);
    expect(argsOf(calls, "order")).toEqual(["created_at"]);
    expect(argsOf(calls, "limit")).toEqual([SWEEP_LIMIT]);
  });

  it("throws on a database error", async () => {
    await expect(findOrdersWithoutCard(fakeSupabase([fail()]).db, NOW)).rejects.toBeTruthy();
  });
});

describe("findDeclinesWithoutReason", () => {
  const candidate = (order: string, courier: number) => ({ order_id: order, courier_tg_id: courier, courier_name: `К${courier}` });

  it("finds refusals without a reason older than 5 minutes and younger than a day", async () => {
    const { db, queries } = fakeSupabase([ok([candidate("o1", 1)]), ok([])]);
    expect(await findDeclinesWithoutReason(db, NOW)).toEqual([{ orderId: "o1", courierTgId: 1, courierName: "К1" }]);
    expect(hasCall(queries[0], "is", "reason", null)).toBe(true);
    expect(argsOf(queries[0], "lt")).toEqual(["created_at", "2026-12-15T11:55:00.000Z"]);
    expect(argsOf(queries[0], "gt")).toEqual(["created_at", "2026-12-14T12:00:00.000Z"]);
    expect(argsOf(queries[1], "in")).toEqual(["entity_id", ["o1"]]);
    expect(argsOf(queries[1], "like")).toEqual(["event", "decline:%"]);
  });

  it("skips refusals the admins already heard about, so they never block new ones", async () => {
    const { db } = fakeSupabase([
      ok([candidate("o1", 1), candidate("o1", 2), candidate("o2", 1)]),
      ok([{ entity_id: "o1", event: "decline:1" }]),
    ]);
    expect((await findDeclinesWithoutReason(db, NOW)).map((d) => `${d.orderId}/${d.courierTgId}`)).toEqual(["o1/2", "o2/1"]);
  });

  it("keeps to the limit", async () => {
    const many = Array.from({ length: 30 }, (_, i) => candidate(`o${i}`, 1));
    const { db } = fakeSupabase([ok(many), ok([])]);
    expect(await findDeclinesWithoutReason(db, NOW)).toHaveLength(SWEEP_LIMIT);
  });

  it("does not ask about notifications when there is nothing to report", async () => {
    const { db, queries } = fakeSupabase([ok([])]);
    expect(await findDeclinesWithoutReason(db, NOW)).toEqual([]);
    expect(queries).toHaveLength(1);
  });

  it("throws on a database error", async () => {
    await expect(findDeclinesWithoutReason(fakeSupabase([fail()]).db, NOW)).rejects.toBeTruthy();
    await expect(findDeclinesWithoutReason(fakeSupabase([ok([candidate("o1", 1)]), fail()]).db, NOW)).rejects.toBeTruthy();
  });
});

describe("escalation rules", () => {
  it("find new option orders older than 10 minutes that were not handed over", async () => {
    const { db, queries } = fakeSupabase([ok([{ id: "o1" }])]);
    expect(await findOrdersToEscalate(db, NOW)).toEqual(["o1"]);
    expect(hasCall(queries[0], "eq", "status", "new")).toBe(true);
    expect(hasCall(queries[0], "is", "escalated_at", null)).toBe(true);
    expect(hasCall(queries[0], "not", "created_via", "is", null)).toBe(true);
    // Курьеры не видят заказ без цены: передавать менеджеру «непринятый» нечего.
    expect(hasCall(queries[0], "not", "price", "is", null)).toBe(true);
    expect(argsOf(queries[0], "lt")).toEqual(["created_at", "2026-12-15T11:50:00.000Z"]);
    // Старые заказы (старше суток) не всплывают в чате админов разом.
    expect(argsOf(queries[0], "gt")).toEqual(["created_at", "2026-12-14T12:00:00.000Z"]);
  });

  it("mark a handover only once and only while the order is new", async () => {
    const { db, queries } = fakeSupabase([ok({ id: "o1" })]);
    expect(await markEscalated(db, "o1", NOW)).toBe(true);
    expect(argsOf(queries[0], "update")).toEqual([{ escalated_at: NOW.toISOString() }]);
    expect(hasCall(queries[0], "eq", "status", "new")).toBe(true);
    expect(hasCall(queries[0], "is", "escalated_at", null)).toBe(true);
    expect(hasCall(queries[0], "not", "price", "is", null)).toBe(true);
    expect(await markEscalated(fakeSupabase([ok(null)]).db, "o1", NOW)).toBe(false);
  });

  it("report only handovers the admins have not heard about", async () => {
    const { db, queries } = fakeSupabase([ok([{ id: "o1" }, { id: "o2" }]), ok([{ entity_id: "o1" }])]);
    expect(await findEscalationsToReport(db, NOW)).toEqual(["o2"]);
    expect(hasCall(queries[0], "eq", "status", "new")).toBe(true);
    expect(hasCall(queries[0], "not", "escalated_at", "is", null)).toBe(true);
    expect(hasCall(queries[1], "eq", "event", "escalated")).toBe(true);
  });

  it("skip the notification lookup when nothing was handed over", async () => {
    const { db, queries } = fakeSupabase([ok([])]);
    expect(await findEscalationsToReport(db, NOW)).toEqual([]);
    expect(queries).toHaveLength(1);
  });

  it("throw on database errors", async () => {
    await expect(findOrdersToEscalate(fakeSupabase([fail()]).db, NOW)).rejects.toBeTruthy();
    await expect(markEscalated(fakeSupabase([fail()]).db, "o1", NOW)).rejects.toBeTruthy();
    await expect(findEscalationsToReport(fakeSupabase([ok([{ id: "o1" }]), fail()]).db, NOW)).rejects.toBeTruthy();
  });
});

describe("price requests (rule 4, P-62)", () => {
  it("find orders waiting for a price that the admins have not heard about", async () => {
    const { db, queries } = fakeSupabase([ok([{ id: "o1" }, { id: "o2" }]), ok([{ entity_id: "o1" }])]);
    expect(await findPriceRequestsToSend(db, NOW)).toEqual(["o2"]);
    expect(hasCall(queries[0], "eq", "status", "new")).toBe(true);
    expect(hasCall(queries[0], "eq", "price_state", "awaiting_price")).toBe(true);
    // Минута на `after()` после заказа, окно — сутки, как у карточек.
    expect(hasCall(queries[0], "lt", "created_at", "2026-12-15T11:59:00.000Z")).toBe(true);
    expect(hasCall(queries[0], "gt", "created_at", "2026-12-14T12:00:00.000Z")).toBe(true);
    expect(hasCall(queries[1], "eq", "event", "price_request")).toBe(true);
    expect(hasCall(queries[1], "not", "sent_at", "is", null)).toBe(true);
  });

  it("skip the notification lookup when no order waits", async () => {
    const { db, queries } = fakeSupabase([ok([])]);
    expect(await findPriceRequestsToSend(db, NOW)).toEqual([]);
    expect(queries).toHaveLength(1);
  });

  it("throw on database errors", async () => {
    await expect(findPriceRequestsToSend(fakeSupabase([fail()]).db, NOW)).rejects.toBeTruthy();
    await expect(findPriceRequestsToSend(fakeSupabase([ok([{ id: "o1" }]), fail()]).db, NOW)).rejects.toBeTruthy();
  });
});
