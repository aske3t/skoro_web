// Чистая база PGlite с цепочкой supabase/migrations/ (P-57). Только для `npm run test:db`.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { expect } from "vitest";

const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations/", import.meta.url));
const STUBS = readFileSync(fileURLToPath(new URL("./stubs.sql", import.meta.url)), "utf8");

export type Db = PGlite;
export type Role = "anon" | "authenticated" | "service_role";

/** Все файлы миграций по порядку имён — как их применяет Supabase CLI. */
export const MIGRATIONS = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith(".sql"))
  .sort();

/**
 * Подмены в тексте миграции перед выполнением. Сами файлы не меняются.
 *
 * `create extension pg_cron | pg_net`: в PGlite этих расширений нет. Их схемы и функции
 * (cron.schedule, net.http_post) создаёт stubs.sql, поэтому оператор просто вырезается.
 */
const EXTENSION_STUBBED = /create extension if not exists (pg_cron|pg_net)\b[^;]*;/gi;

function prepare(sql: string): string {
  return sql.replace(EXTENSION_STUBBED, "-- [test:db] расширение подменено заглушкой из stubs.sql");
}

/** Чистая база с заглушками и миграциями до `stopBefore` (имя файла, не включая его). */
export async function createDb(stopBefore?: string): Promise<{ db: Db; applyRest: () => Promise<void> }> {
  const db = new PGlite();
  await db.exec(STUBS);

  const cut = stopBefore ? MIGRATIONS.indexOf(stopBefore) : MIGRATIONS.length;
  if (cut < 0) throw new Error(`нет миграции ${stopBefore}`);

  await apply(db, MIGRATIONS.slice(0, cut));
  return { db, applyRest: () => apply(db, MIGRATIONS.slice(cut)) };
}

/** Чистая база со всей цепочкой миграций. */
export async function migratedDb(): Promise<Db> {
  return (await createDb()).db;
}

async function apply(db: Db, files: string[]): Promise<void> {
  for (const file of files) {
    const sql = prepare(readFileSync(MIGRATIONS_DIR + file, "utf8"));
    try {
      // Как Supabase CLI: файл целиком в одной транзакции.
      await db.transaction((tx) => tx.exec(sql));
    } catch (error) {
      throw new Error(`миграция ${file} не применилась: ${(error as Error).message}`, { cause: error });
    }
  }
}

/** Выполняет fn от имени роли и возвращает роль postgres, даже если fn упала. */
export async function asRole<T>(db: Db, role: Role, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
  }
}

/** Ждёт ошибку Postgres с кодом SQLSTATE и/или текстом (`raise exception '…'`). */
export async function expectPgError(
  promise: Promise<unknown>,
  expected: { code?: string; message?: string | RegExp; constraint?: string },
): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e as { code?: string; message?: string; constraint?: string },
  );
  expect(error, "ожидалась ошибка Postgres").not.toBeNull();
  if (expected.code) expect(error?.code).toBe(expected.code);
  if (expected.constraint) expect(error?.constraint).toBe(expected.constraint);
  if (typeof expected.message === "string") expect(error?.message).toBe(expected.message);
  else if (expected.message) expect(error?.message).toMatch(expected.message);
}

/** Одно значение первой строки. */
export async function scalar<T>(db: Db, sql: string, params: unknown[] = []): Promise<T> {
  const result = await db.query<Record<string, T>>(sql, params);
  const row = result.rows[0];
  if (!row) throw new Error(`пустой результат: ${sql}`);
  return Object.values(row)[0] as T;
}

/** Число строк по условию. */
export async function count(db: Db, sql: string, params: unknown[] = []): Promise<number> {
  return Number(await scalar<number | bigint>(db, `select count(*) from (${sql}) as t`, params));
}
