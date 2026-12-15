import { describe, expect, it } from "vitest";
import { argsOf, fail, fakeSupabase, hasCall, ok } from "@/test-utils/fake-supabase";
import { cutoff, findOrdersWithoutCard, SWEEP_LIMIT } from "./sweep";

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
    expect(argsOf(calls, "lt")).toEqual(["created_at", "2026-12-15T11:59:00.000Z"]);
    expect(argsOf(calls, "order")).toEqual(["created_at"]);
    expect(argsOf(calls, "limit")).toEqual([SWEEP_LIMIT]);
  });

  it("throws on a database error", async () => {
    await expect(findOrdersWithoutCard(fakeSupabase([fail()]).db, NOW)).rejects.toBeTruthy();
  });
});
