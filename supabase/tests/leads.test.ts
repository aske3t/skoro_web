// Статусы и заметки вопросов с сайта: миграции lead_stages_location_note и lead_notes
// (db-security.md §10, §11). База проверяет только список статусов и длину текстов; переходы
// (new → deciding ⇄ declined, signed — из admin_create_client, отказ только с причиной)
// проверяет код админки условным update — их здесь нет.
import { beforeAll, describe, expect, test } from "vitest";
import { asRole, expectPgError, migratedDb, type Db } from "./db";
import { insertLead } from "./fixtures";

let db: Db;

beforeAll(async () => {
  db = await migratedDb();
});

describe("leads_status_check", () => {
  test.each(["new", "in_progress", "done", "spam", "deciding", "declined", "signed"])(
    "разрешён статус %s",
    async (status) => {
      const id = await insertLead(db, "question");
      await db.query("update public.leads set status = $2 where id = $1", [id, status]);
      const rows = await db.query("select status from public.leads where id = $1", [id]);
      expect(rows.rows).toEqual([{ status }]);
    },
  );

  test.each(["", "unknown", "Signed", "accepted"])("запрещён статус %j", async (status) => {
    const id = await insertLead(db, "question");
    await expectPgError(db.query("update public.leads set status = $2 where id = $1", [id, status]), {
      code: "23514",
      constraint: "leads_status_check",
    });
  });

  test("статус не может быть null", async () => {
    const id = await insertLead(db, "question");
    await expectPgError(db.query("update public.leads set status = null where id = $1", [id]), { code: "23502" });
  });
});

describe("admin_note и decline_reason", () => {
  test.each(["admin_note", "decline_reason"])("%s: 1000 знаков можно, 1001 — нет", async (column) => {
    const id = await insertLead(db, "question");
    await db.query(`update public.leads set ${column} = $2 where id = $1`, [id, "я".repeat(1000)]);
    await expectPgError(db.query(`update public.leads set ${column} = $2 where id = $1`, [id, "я".repeat(1001)]), {
      code: "23514",
    });
  });

  test.each(["anon", "authenticated"] as const)("%s не читает и не пишет новые колонки", async (role) => {
    await asRole(db, role, async () => {
      await expectPgError(db.query("select admin_note, decline_reason from public.leads"), { code: "42501" });
      await expectPgError(db.query("update public.leads set admin_note = 'x'"), { code: "42501" });
    });
  });
});

describe("client_locations.note", () => {
  test("1000 знаков можно, 1001 — нет", async () => {
    const { rows } = await db.query<{ id: string }>(
      "insert into public.clients (type, name) values ('person', 'Тест') returning id",
    );
    const clientId = rows[0].id;
    await db.query(
      "insert into public.client_locations (client_id, name, address, note) values ($1, 'Склад', 'Testovací 4, Brno', $2)",
      [clientId, "я".repeat(1000)],
    );
    await expectPgError(
      db.query(
        "insert into public.client_locations (client_id, name, address, note) values ($1, 'Склад', 'Testovací 4, Brno', $2)",
        [clientId, "я".repeat(1001)],
      ),
      { code: "23514" },
    );
  });
});
