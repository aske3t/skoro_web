import { afterEach, describe, expect, it, vi } from "vitest";
import { argsOf, fail, fakeSupabase, hasCall, ok } from "@/test-utils/fake-supabase";
import { listQuestionLeads, saveLeadCard, saveQuestionNote, setQuestionStage } from "./question-leads";
import { isLeadNoteField, isManualStage, nextStages } from "./stages";

const LEAD = "22222222-2222-4222-8222-222222222222";
const ACTOR = { id: 100, name: "Анна" };
const NOW = new Date("2026-12-17T10:00:00Z");

afterEach(() => vi.restoreAllMocks());

describe("stages", () => {
  it.each([
    ["new", ["deciding", "declined"]],
    ["deciding", ["declined"]],
    ["declined", ["deciding"]],
    ["signed", []],
    ["spam", []],
  ])("from %s", (status, next) => expect(nextStages(status)).toEqual(next));

  it("does not let an admin set signed by hand", () => {
    expect(isManualStage("signed")).toBe(false);
    expect(isManualStage("deciding")).toBe(true);
  });

  it("knows only the note and the reason", () => {
    expect(isLeadNoteField("note")).toBe(true);
    expect(isLeadNoteField("reason")).toBe(true);
    expect(isLeadNoteField("admin_note")).toBe(false);
  });
});

describe("setQuestionStage", () => {
  it("changes only a question without a client, from an allowed status, with the reason", async () => {
    const { db, queries } = fakeSupabase([ok({ id: LEAD, status: "declined" })]);
    expect(await setQuestionStage(db, LEAD, "declined", ACTOR, "Дорого", NOW)).toMatchObject({ code: "ok" });
    expect(argsOf(queries[0], "update")).toEqual([
      {
        status: "declined",
        handled_by_tg_id: 100,
        handled_by_name: "Анна",
        handled_at: NOW.toISOString(),
        decline_reason: "Дорого",
      },
    ]);
    expect(hasCall(queries[0], "eq", "id", LEAD)).toBe(true);
    expect(hasCall(queries[0], "eq", "kind", "question")).toBe(true);
    expect(hasCall(queries[0], "is", "client_id", null)).toBe(true);
    expect(argsOf(queries[0], "in")).toEqual(["status", ["new", "deciding"]]);
  });

  it("keeps the old reason when the lead goes back to deciding", async () => {
    const { db, queries } = fakeSupabase([ok({ id: LEAD, status: "deciding" })]);
    await setQuestionStage(db, LEAD, "deciding", ACTOR, "ignored", NOW);
    const update = argsOf(queries[0], "update")?.[0] as Record<string, unknown>;
    expect(update.status).toBe("deciding");
    expect(Object.keys(update)).not.toContain("decline_reason");
  });

  it("returns what is in the database when another admin was first", async () => {
    const { db } = fakeSupabase([ok(null), ok({ id: LEAD, status: "signed" })]);
    expect(await setQuestionStage(db, LEAD, "declined", ACTOR, "Дорого", NOW)).toMatchObject({
      code: "unchanged",
      lead: { status: "signed" },
    });
  });

  it("reports an unknown lead and throws on a database error", async () => {
    expect(await setQuestionStage(fakeSupabase([ok(null), ok(null)]).db, LEAD, "deciding", ACTOR)).toEqual({ code: "not_found" });
    await expect(setQuestionStage(fakeSupabase([fail("23514")]).db, LEAD, "deciding", ACTOR)).rejects.toMatchObject({ code: "23514" });
  });
});

describe("saveQuestionNote", () => {
  it.each([
    ["note", "deciding", { admin_note: "Перезвонить в январе" }],
    ["reason", "declined", { decline_reason: "Перезвонить в январе" }],
  ] as const)("writes the %s only while the lead is %s and has no client", async (field, status, update) => {
    const { db, queries } = fakeSupabase([ok({ id: LEAD, status })]);
    expect(await saveQuestionNote(db, LEAD, field, "Перезвонить в январе")).toMatchObject({ code: "ok" });
    expect(argsOf(queries[0], "update")).toEqual([update]);
    expect(hasCall(queries[0], "eq", "status", status)).toBe(true);
    expect(hasCall(queries[0], "eq", "kind", "question")).toBe(true);
    expect(hasCall(queries[0], "is", "client_id", null)).toBe(true);
  });

  it("clears the note with null", async () => {
    const { db, queries } = fakeSupabase([ok({ id: LEAD, status: "deciding" })]);
    await saveQuestionNote(db, LEAD, "note", null);
    expect(argsOf(queries[0], "update")).toEqual([{ admin_note: null }]);
  });

  it("writes nothing and returns the current lead after another admin's change", async () => {
    const { db } = fakeSupabase([ok(null), ok({ id: LEAD, status: "declined" })]);
    expect(await saveQuestionNote(db, LEAD, "note", "x")).toMatchObject({ code: "unchanged", lead: { status: "declined" } });
  });
});

describe("listQuestionLeads", () => {
  it("asks only for questions in the tracked statuses, newest first", async () => {
    const { db, queries } = fakeSupabase([ok([])]);
    await listQuestionLeads(db);
    expect(hasCall(queries[0], "eq", "kind", "question")).toBe(true);
    expect(argsOf(queries[0], "in")).toEqual(["status", ["new", "deciding", "declined", "signed"]]);
    expect(argsOf(queries[0], "order")).toEqual(["created_at", { ascending: false }]);
  });
});

describe("saveLeadCard", () => {
  it("saves the position and does not throw when the database fails", async () => {
    const { db, queries } = fakeSupabase([ok(null), fail("42501")]);
    await saveLeadCard(db, LEAD, { chatId: -100, messageId: 7 });
    expect(argsOf(queries[0], "update")).toEqual([{ tg_chat_id: -100, tg_message_id: 7 }]);

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(saveLeadCard(db, LEAD, { chatId: -100, messageId: 7 })).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledOnce();
  });
});
