// Совместимость: строки, созданные до миграции, после неё остаются рабочими
// (db-security.md §10–§12). База поднимается до миграции, получает данные «прежнего» кода,
// затем применяется остаток цепочки.
import { describe, expect, test } from "vitest";
import { createDb, expectPgError } from "./db";
import { insertLead, uuid } from "./fixtures";

describe("location_kinds: старые точки", () => {
  test("точка, созданная до миграции, становится точкой забора", async () => {
    const { db, applyRest } = await createDb("20261218120000_location_kinds.sql");
    const clientId = uuid();
    await db.query("insert into public.clients (id, type, name) values ($1, 'person', 'Тестовый клиент')", [clientId]);
    await db.query(
      "insert into public.client_locations (client_id, name, address) values ($1, 'Склад', 'Testovací 3, Brno')",
      [clientId],
    );

    await applyRest();

    const rows = await db.query("select is_pickup, is_dropoff from public.client_locations where client_id = $1", [clientId]);
    expect(rows.rows).toEqual([{ is_pickup: true, is_dropoff: false }]);
  });
});

describe("статусы вопросов: lead_stages_location_note и lead_notes", () => {
  test("старые заявки сохраняют статус, новые колонки у них пустые", async () => {
    const { db, applyRest } = await createDb("20261217100000_lead_stages_location_note.sql");
    const ids: Record<string, string> = {};
    for (const status of ["new", "in_progress", "done", "spam"]) {
      ids[status] = await insertLead(db, "question", { status });
    }
    // До миграции новых статусов нет.
    await expectPgError(insertLead(db, "question", { status: "deciding" }), {
      code: "23514",
      constraint: "leads_status_check",
    });

    await applyRest();

    const rows = await db.query<{ id: string; status: string; admin_note: null; decline_reason: null }>(
      "select id, status, admin_note, decline_reason from public.leads",
    );
    expect(rows.rows).toHaveLength(4);
    for (const row of rows.rows) {
      expect(row).toEqual({ id: ids[row.status], status: row.status, admin_note: null, decline_reason: null });
    }
  });
});
