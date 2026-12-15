import { describe, expect, it, vi } from "vitest";
import { argsOf, fail, fakeSupabase, hasCall, ok } from "@/test-utils/fake-supabase";
import { findDeclineByPrompt, recordDecline, saveDeclinePrompt, saveDeclineReason } from "./declines";

const ORDER_ID = "33333333-3333-4333-8333-333333333333";
const COURIER = { telegramId: 300, name: "Иван" };
const NOW = new Date("2026-12-15T12:00:00Z");

describe("recordDecline", () => {
  it("records a refusal of a new order", async () => {
    const { db, queries } = fakeSupabase([ok({ status: "new" }), ok(null)]);
    expect(await recordDecline(db, ORDER_ID, COURIER)).toBe("ok");
    expect(argsOf(queries[1], "insert")).toEqual([{ order_id: ORDER_ID, courier_tg_id: 300, courier_name: "Иван" }]);
  });

  it("does not record a refusal of an order that is no longer new", async () => {
    const { db, queries } = fakeSupabase([ok({ status: "in_progress" })]);
    expect(await recordDecline(db, ORDER_ID, COURIER)).toBe("not_open");
    expect(queries).toHaveLength(1);
  });

  it("tells a second refusal of the same courier", async () => {
    expect(await recordDecline(fakeSupabase([ok({ status: "new" }), fail("23505")]).db, ORDER_ID, COURIER)).toBe("already");
  });

  it("reports an unknown order and database errors", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await recordDecline(fakeSupabase([ok(null)]).db, ORDER_ID, COURIER)).toBe("not_found");
    expect(await recordDecline(fakeSupabase([fail()]).db, ORDER_ID, COURIER)).toBe("error");
    expect(await recordDecline(fakeSupabase([ok({ status: "new" }), fail()]).db, ORDER_ID, COURIER)).toBe("error");
    error.mockRestore();
  });
});

describe("prompt and reason", () => {
  it("saves where the bot asked for the reason", async () => {
    const { db, queries } = fakeSupabase([ok(null)]);
    await saveDeclinePrompt(db, ORDER_ID, 300, { chatId: -100, messageId: 77 });
    expect(argsOf(queries[0], "update")).toEqual([{ prompt_chat_id: -100, prompt_message_id: 77 }]);
    expect(hasCall(queries[0], "eq", "order_id", ORDER_ID)).toBe(true);
    expect(hasCall(queries[0], "eq", "courier_tg_id", 300)).toBe(true);
  });

  it("finds the refusal by the prompt message", async () => {
    const { db, queries } = fakeSupabase([
      ok({ id: "d1", order_id: ORDER_ID, courier_tg_id: 300, courier_name: "Иван", reason: null }),
    ]);
    expect(await findDeclineByPrompt(db, -100, 77)).toEqual({
      id: "d1",
      orderId: ORDER_ID,
      courierTgId: 300,
      courierName: "Иван",
      reason: null,
    });
    expect(hasCall(queries[0], "eq", "prompt_chat_id", -100)).toBe(true);
    expect(hasCall(queries[0], "eq", "prompt_message_id", 77)).toBe(true);
    expect(await findDeclineByPrompt(fakeSupabase([ok(null)]).db, -100, 78)).toBeNull();
  });

  it("writes the reason once, trimmed and capped", async () => {
    const { db, queries } = fakeSupabase([ok({ id: "d1" })]);
    expect(await saveDeclineReason(db, "d1", `  ${"x".repeat(1200)} `, NOW)).toBe(true);
    const [update] = argsOf(queries[0], "update") as [{ reason: string; reason_at: string }];
    expect(update.reason).toHaveLength(1000);
    expect(update.reason_at).toBe(NOW.toISOString());
    expect(hasCall(queries[0], "is", "reason", null)).toBe(true);
    expect(await saveDeclineReason(fakeSupabase([ok(null)]).db, "d1", "далеко", NOW)).toBe(false);
  });
});
