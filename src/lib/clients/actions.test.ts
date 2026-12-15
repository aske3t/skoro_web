import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fail, fakeSupabase, hasCall, ok, type QueryResult } from "@/test-utils/fake-supabase";
import { signInitData } from "@/test-utils/telegram-init-data";

vi.mock("server-only", () => ({}));
vi.mock("../supabase/admin.ts", () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from "../supabase/admin";
import * as actions from "./actions";

const SERVICE_TOKEN = "654321:service-test-token";
const CLIENT_TOKEN = "123456:client-test-token";
const ADMIN = { id: 100, first_name: "Анна" };
const CLIENT_ID = "11111111-1111-4111-8111-111111111111";
const LEAD_ID = "22222222-2222-4222-8222-222222222222";

const initData = ({
  token = SERVICE_TOKEN,
  user = ADMIN as { id: number; first_name: string },
  ageSeconds = 60,
  extra = {} as Record<string, string>,
} = {}) =>
  signInitData(
    { auth_date: String(Math.floor(Date.now() / 1000) - ageSeconds), user: JSON.stringify(user), ...extra },
    token,
  );

function forged(): string {
  const params = new URLSearchParams(initData({ user: { id: 999, first_name: "X" } }));
  params.set("user", JSON.stringify(ADMIN));
  return params.toString();
}

function useDb(results: QueryResult[]) {
  const fake = fakeSupabase(results);
  vi.mocked(createAdminClient).mockReturnValue(fake.db);
  return fake.queries;
}

beforeEach(() => {
  vi.mocked(createAdminClient).mockReset();
  vi.stubEnv("TELEGRAM_BOT_TOKEN", SERVICE_TOKEN);
  vi.stubEnv("TELEGRAM_CLIENT_BOT_TOKEN", CLIENT_TOKEN);
  vi.stubEnv("TELEGRAM_ADMIN_IDS", "100");
  vi.stubEnv("TELEGRAM_COURIER_IDS", "200");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// Перебираются все экспорты файла: новый action без проверки админа уронит этот тест сам,
// дописывать его для каждого action не нужно (ADR-0007 §2).
describe("access to every admin action", () => {
  const all = Object.entries(actions) as [string, (...args: unknown[]) => Promise<unknown>][];
  const outsiders: [who: string, initData: () => unknown, code: string][] = [
    ["no initData", () => undefined, "unauthorized"],
    ["empty initData", () => "", "unauthorized"],
    ["an object instead of a string", () => ({ user: ADMIN }), "unauthorized"],
    ["a forged user", forged, "unauthorized"],
    ["the client bot", () => initData({ token: CLIENT_TOKEN }), "unauthorized"],
    ["a session older than a day", () => initData({ ageSeconds: 25 * 3600 }), "unauthorized"],
    ["a courier", () => initData({ user: { id: 200, first_name: "К" } }), "forbidden"],
    ["a stranger", () => initData({ user: { id: 999, first_name: "X" } }), "forbidden"],
  ];

  it("finds the actions", () => expect(all.length).toBeGreaterThan(0));

  it.each(all.flatMap(([name, action]) => outsiders.map(([who, raw, code]) => ({ name, action, who, raw, code }))))(
    "$name refuses $who before touching the database",
    async ({ action, raw, code }) => {
      expect(await action(raw(), CLIENT_ID)).toEqual({ status: "error", code });
      expect(createAdminClient).not.toHaveBeenCalled();
    },
  );
});

describe("openAdmin", () => {
  const withLead = (value = `lead_${LEAD_ID}`) => initData({ extra: { start_param: value } });

  it("leads to the list without a lead", async () => {
    const queries = useDb([]);
    expect(await actions.openAdmin(initData())).toEqual({ status: "ok", to: "clients" });
    expect(await actions.openAdmin(withLead("lead_1"))).toEqual({ status: "ok", to: "clients" });
    expect(queries).toEqual([]);
  });

  it("leads to the form for a new cooperation lead", async () => {
    const queries = useDb([ok({ kind: "question", client_id: null })]);
    expect(await actions.openAdmin(withLead())).toEqual({ status: "ok", to: "new", leadId: LEAD_ID });
    expect(hasCall(queries[0], "eq", "id", LEAD_ID)).toBe(true);
  });

  it("leads to the client already created from the lead", async () => {
    useDb([ok({ kind: "question", client_id: CLIENT_ID })]);
    expect(await actions.openAdmin(withLead())).toEqual({ status: "ok", to: "client", clientId: CLIENT_ID });
  });

  it.each([
    ["a missing lead", null, "not_found"],
    ["an order lead", { kind: "order", client_id: null }, "lead_not_question"],
  ])("refuses %s", async (_, row, code) => {
    useDb([ok(row)]);
    expect(await actions.openAdmin(withLead())).toEqual({ status: "error", code });
  });
});

describe("loadClients", () => {
  it("returns the list", async () => {
    const client = { id: CLIENT_ID, name: "Клиент А", type: "company", ico: "12345678", status: "active" };
    useDb([ok([{ ...client, client_contacts: [{ id: "1" }, { id: "2" }] }])]);
    expect(await actions.loadClients(initData())).toEqual({ status: "ok", clients: [{ ...client, contacts: 2 }] });
  });

  it("logs only the code of a database error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    useDb([{ data: null, error: { code: "22P02", message: "invalid input: «Клиент А»" } }]);
    expect(await actions.loadClients(initData())).toEqual({ status: "error", code: "server_error" });
    expect(log.mock.calls.flat().join(" ")).toContain("22P02");
    expect(log.mock.calls.flat().join(" ")).not.toContain("Клиент А");
  });
});

describe("loadClient", () => {
  it.each(["", "1", `${CLIENT_ID} or 1=1`, { id: CLIENT_ID }])("answers not_found to a bad id %j", async (id) => {
    const queries = useDb([]);
    expect(await actions.loadClient(initData(), id as string)).toEqual({ status: "error", code: "not_found" });
    expect(queries).toEqual([]);
  });

  it("answers not_found to an unknown client and server_error to a failed query", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    useDb([ok(null), ok([])]);
    expect(await actions.loadClient(initData(), CLIENT_ID)).toEqual({ status: "error", code: "not_found" });
    useDb([ok(null), fail("42501")]);
    expect(await actions.loadClient(initData(), CLIENT_ID)).toEqual({ status: "error", code: "server_error" });
  });
});
