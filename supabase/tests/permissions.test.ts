// Права anon / authenticated / service_role на таблицы клиентов и админские функции
// (db-security.md §1, §7–§9, §13, §14).
import { beforeAll, describe, expect, test } from "vitest";
import { asRole, expectPgError, migratedDb, type Db } from "./db";

/** Таблицы только для сервера: RLS включён, политик нет, anon и authenticated — ни одного права. */
const SERVER_ONLY_TABLES = [
  "leads",
  "newsletter_subscribers",
  "clients",
  "client_contacts",
  "client_locations",
  "telegram_users",
  "service_options",
  "client_options",
  "notifications",
  "bot_sessions",
  "order_declines",
];

const TABLE_PRIVILEGES = ["select", "insert", "update", "delete", "truncate", "references", "trigger"];

const SERVER_ONLY_SEQUENCES = ["leads_number_seq", "orders_number_seq"];

/** Функции только для сервера: security definer, пустой search_path, execute — только service_role. */
const ADMIN_FUNCTIONS = [
  "admin_create_client(jsonb)",
  "admin_add_client_service(jsonb)",
  "admin_update_location(jsonb)",
  "create_option_order(uuid, uuid, text, jsonb, numeric, jsonb, text, uuid, text, text, timestamptz, text, text)",
];

const CLIENT_ROLES = ["anon", "authenticated"] as const;

let db: Db;

beforeAll(async () => {
  db = await migratedDb();
});

async function hasTablePrivilege(role: string, table: string, privilege: string): Promise<boolean> {
  const { rows } = await db.query<{ ok: boolean }>("select has_table_privilege($1, $2, $3) as ok", [
    role,
    `public.${table}`,
    privilege,
  ]);
  return rows[0].ok;
}

describe("таблицы только для сервера", () => {
  test.each(SERVER_ONLY_TABLES)("%s: RLS включён, политик нет", async (table) => {
    const { rows } = await db.query<{ rls: boolean; policies: number }>(
      `select c.relrowsecurity as rls,
              (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = $1`,
      [table],
    );
    expect(rows).toEqual([{ rls: true, policies: 0 }]);
  });

  test.each(SERVER_ONLY_TABLES.flatMap((t) => CLIENT_ROLES.map((r) => [t, r] as const)))(
    "%s: у %s нет ни одного права",
    async (table, role) => {
      const granted: string[] = [];
      for (const privilege of TABLE_PRIVILEGES) {
        if (await hasTablePrivilege(role, table, privilege)) granted.push(privilege);
      }
      expect(granted).toEqual([]);
    },
  );

  test.each(SERVER_ONLY_TABLES.flatMap((t) => CLIENT_ROLES.map((r) => [t, r] as const)))(
    "%s: select от %s → 42501",
    async (table, role) => {
      await asRole(db, role, () =>
        expectPgError(db.query(`select * from public.${table} limit 1`), { code: "42501" }),
      );
    },
  );

  test.each(SERVER_ONLY_TABLES)("%s: service_role читает и пишет", async (table) => {
    for (const privilege of ["select", "insert", "update", "delete"]) {
      expect(await hasTablePrivilege("service_role", table, privilege), privilege).toBe(true);
    }
  });

  test.each(SERVER_ONLY_SEQUENCES.flatMap((s) => CLIENT_ROLES.map((r) => [s, r] as const)))(
    "последовательность %s: у %s нет доступа",
    async (sequence, role) => {
      const { rows } = await db.query<{ usage: boolean; sel: boolean; upd: boolean }>(
        `select has_sequence_privilege($1, $2, 'usage') as usage,
                has_sequence_privilege($1, $2, 'select') as sel,
                has_sequence_privilege($1, $2, 'update') as upd`,
        [role, `public.${sequence}`],
      );
      expect(rows[0]).toEqual({ usage: false, sel: false, upd: false });
    },
  );
});

describe("функции только для сервера", () => {
  async function fn(signature: string) {
    const { rows } = await db.query<{
      definer: boolean;
      config: string[] | null;
      public_execute: boolean;
    }>(
      `select p.prosecdef as definer, p.proconfig as config,
              exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                      where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_execute
       from pg_proc p where p.oid = $1::regprocedure`,
      [`public.${signature}`],
    );
    return rows[0];
  }

  async function canExecute(role: string, signature: string): Promise<boolean> {
    const { rows } = await db.query<{ ok: boolean }>("select has_function_privilege($1, $2, 'execute') as ok", [
      role,
      `public.${signature}`,
    ]);
    return rows[0].ok;
  }

  test.each(ADMIN_FUNCTIONS)("%s: security definer, search_path = ''", async (signature) => {
    const info = await fn(signature);
    expect(info.definer).toBe(true);
    expect(info.config).toEqual(['search_path=""']);
  });

  test.each(ADMIN_FUNCTIONS)("%s: execute только у service_role, не у PUBLIC", async (signature) => {
    expect((await fn(signature)).public_execute).toBe(false);
    expect(await canExecute("anon", signature)).toBe(false);
    expect(await canExecute("authenticated", signature)).toBe(false);
    expect(await canExecute("service_role", signature)).toBe(true);
  });

  test.each(ADMIN_FUNCTIONS.slice(0, 3).flatMap((s) => CLIENT_ROLES.map((r) => [s, r] as const)))(
    "%s: вызов от %s → 42501",
    async (signature, role) => {
      const name = signature.slice(0, signature.indexOf("("));
      await asRole(db, role, () =>
        expectPgError(db.query(`select public.${name}('{}'::jsonb)`), { code: "42501" }),
      );
    },
  );

  test("client_options_check_owner: нет execute у anon и authenticated", async () => {
    const info = await fn("client_options_check_owner()");
    expect(info.public_execute).toBe(false);
    expect(info.config).toEqual(['search_path=""']);
    expect(await canExecute("anon", "client_options_check_owner()")).toBe(false);
    expect(await canExecute("authenticated", "client_options_check_owner()")).toBe(false);
  });
});
