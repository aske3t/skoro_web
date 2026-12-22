// Обход заказов: миграция orders_sweep (db-security.md §8). pg_cron, pg_net и Vault здесь —
// заглушки из stubs.sql: проверяется, что задачи заведены и команда обхода выполнима.
import { beforeAll, describe, expect, test } from "vitest";
import { count, migratedDb, scalar, type Db } from "./db";

let db: Db;

beforeAll(async () => {
  db = await migratedDb();
});

async function job(name: string) {
  const { rows } = await db.query<{ schedule: string; command: string }>(
    "select schedule, command from cron.job where jobname = $1",
    [name],
  );
  return rows;
}

describe("задачи pg_cron", () => {
  test("orders-sweep раз в минуту, очистка истории раз в сутки", async () => {
    expect((await job("orders-sweep")).map((j) => j.schedule)).toEqual(["* * * * *"]);
    expect((await job("orders-sweep-history-cleanup")).map((j) => j.schedule)).toEqual(["17 3 * * *"]);
  });

  test("пока секретов в Vault нет, обход ничего не отправляет", async () => {
    const [{ command }] = await job("orders-sweep");
    await db.exec("delete from net.test_requests; delete from vault.secrets;");
    await db.exec(command);
    expect(await count(db, "select 1 from net.test_requests")).toBe(0);
  });

  test("с секретами — один POST с адресом и Bearer из Vault", async () => {
    const [{ command }] = await job("orders-sweep");
    await db.exec("delete from net.test_requests; delete from vault.secrets;");
    await db.query(
      "insert into vault.secrets (name, secret) values ('orders_cron_url', 'https://example.test/api/sweep'), ('cron_secret', 'test-secret')",
    );
    await db.exec(command);

    const { rows } = await db.query("select url, body, headers, timeout_milliseconds from net.test_requests");
    expect(rows).toEqual([
      {
        url: "https://example.test/api/sweep",
        body: {},
        headers: { "Content-Type": "application/json", Authorization: "Bearer test-secret" },
        timeout_milliseconds: 10000,
      },
    ]);
  });

  test("очистка удаляет историю старше 7 дней", async () => {
    const [{ command }] = await job("orders-sweep-history-cleanup");
    await db.exec(`insert into cron.job_run_details (end_time) values (now() - interval '8 days'), (now() - interval '1 day')`);
    await db.exec(command);
    expect(await scalar<number>(db, "select count(*)::int from cron.job_run_details")).toBe(1);
  });
});
