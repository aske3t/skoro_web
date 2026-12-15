import { describe, expect, it, vi } from "vitest";
import { argsOf, fail, fakeSupabase, hasCall, ok } from "@/test-utils/fake-supabase";
import { deliverOnce, listNotifications } from "./deliver";

const KEY = { entity: "order", entityId: "order-1", event: "accepted", channel: "telegram" } as const;
const NOW = new Date("2026-11-05T13:00:00Z");

describe("deliverOnce", () => {
  it("creates the row, claims the attempt, sends and records it", async () => {
    const send = vi.fn(async () => {});
    const { db, queries } = fakeSupabase([
      ok(null),
      ok({ id: "n1", attempts: 0, sent_at: null }),
      ok({ id: "n1" }),
      ok(null),
    ]);
    expect(await deliverOnce(db, KEY, "42", send, NOW)).toBe("sent");
    expect(send).toHaveBeenCalledTimes(1);

    expect(argsOf(queries[0], "upsert")).toEqual([
      { entity: "order", entity_id: "order-1", event: "accepted", channel: "telegram", recipient: "42" },
      { onConflict: "entity,entity_id,event,channel", ignoreDuplicates: true },
    ]);
    expect(argsOf(queries[2], "update")).toEqual([{ attempts: 1, recipient: "42" }]);
    expect(hasCall(queries[2], "eq", "attempts", 0)).toBe(true);
    expect(hasCall(queries[2], "is", "sent_at", null)).toBe(true);
    expect(argsOf(queries[3], "update")).toEqual([{ sent_at: NOW.toISOString(), last_error: null }]);
  });

  it("stops after the attempts cap", async () => {
    const send = vi.fn(async () => {});
    const { db, queries } = fakeSupabase([ok(null), ok({ id: "n1", attempts: 5, sent_at: null })]);
    expect(await deliverOnce(db, KEY, "42", send, NOW, { maxAttempts: 5 })).toBe("exhausted");
    expect(send).not.toHaveBeenCalled();
    expect(queries).toHaveLength(2);
  });

  it("keeps trying below the cap", async () => {
    const send = vi.fn(async () => {});
    const { db } = fakeSupabase([ok(null), ok({ id: "n1", attempts: 4, sent_at: null }), ok({ id: "n1" }), ok(null)]);
    expect(await deliverOnce(db, KEY, "42", send, NOW, { maxAttempts: 5 })).toBe("sent");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not send twice", async () => {
    const send = vi.fn(async () => {});
    const { db, queries } = fakeSupabase([ok(null), ok({ id: "n1", attempts: 1, sent_at: "2026-11-05T12:00:00Z" })]);
    expect(await deliverOnce(db, KEY, "42", send, NOW)).toBe("already_sent");
    expect(send).not.toHaveBeenCalled();
    expect(queries).toHaveLength(2);
  });

  it("leaves the attempt to a request that claimed it first", async () => {
    const send = vi.fn(async () => {});
    const { db } = fakeSupabase([ok(null), ok({ id: "n1", attempts: 0, sent_at: null }), ok(null)]);
    expect(await deliverOnce(db, KEY, "42", send, NOW)).toBe("busy");
    expect(send).not.toHaveBeenCalled();
  });

  it("records a failed send for a later retry", async () => {
    const send = vi.fn(async () => Promise.reject(new Error("403: Forbidden: bot was blocked by the user")));
    const { db, queries } = fakeSupabase([
      ok(null),
      ok({ id: "n1", attempts: 2, sent_at: null }),
      ok({ id: "n1" }),
      ok(null),
    ]);
    expect(await deliverOnce(db, KEY, "42", send, NOW)).toBe("failed");
    expect(argsOf(queries[2], "update")).toEqual([{ attempts: 3, recipient: "42" }]);
    expect(argsOf(queries[3], "update")).toEqual([{ last_error: "403: Forbidden: bot was blocked by the user" }]);
  });

  it("keeps a long error short", async () => {
    const send = vi.fn(async () => Promise.reject(new Error("x".repeat(2000))));
    const { db, queries } = fakeSupabase([ok(null), ok({ id: "n1", attempts: 0, sent_at: null }), ok({ id: "n1" }), ok(null)]);
    await deliverOnce(db, KEY, "42", send, NOW);
    expect((argsOf(queries[3], "update")?.[0] as { last_error: string }).last_error).toHaveLength(500);
  });

  it("reports a sent message even when recording it fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db } = fakeSupabase([ok(null), ok({ id: "n1", attempts: 0, sent_at: null }), ok({ id: "n1" }), fail()]);
    expect(await deliverOnce(db, KEY, "42", async () => {}, NOW)).toBe("sent");
    error.mockRestore();
  });

  it("throws when the database fails before sending", async () => {
    const send = vi.fn(async () => {});
    await expect(deliverOnce(fakeSupabase([fail()]).db, KEY, "42", send, NOW)).rejects.toBeTruthy();
    await expect(deliverOnce(fakeSupabase([ok(null), fail()]).db, KEY, "42", send, NOW)).rejects.toBeTruthy();
    await expect(
      deliverOnce(fakeSupabase([ok(null), ok({ id: "n1", attempts: 0, sent_at: null }), fail()]).db, KEY, "42", send, NOW),
    ).rejects.toBeTruthy();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("listNotifications", () => {
  it("lists the state of every event and channel of the entity", async () => {
    const { db, queries } = fakeSupabase([
      ok([{ event: "accepted", channel: "telegram", sent_at: "2026-11-05T12:00:00Z", last_error: null }]),
    ]);
    expect(await listNotifications(db, "order", "order-1")).toEqual([
      { event: "accepted", channel: "telegram", sentAt: "2026-11-05T12:00:00Z", lastError: null },
    ]);
    expect(hasCall(queries[0], "eq", "entity", "order")).toBe(true);
    expect(hasCall(queries[0], "eq", "entity_id", "order-1")).toBe(true);
  });

  it("throws on a database error", async () => {
    await expect(listNotifications(fakeSupabase([fail()]).db, "order", "order-1")).rejects.toBeTruthy();
  });
});
