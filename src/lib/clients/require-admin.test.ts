import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signInitData } from "@/test-utils/telegram-init-data";

vi.mock("server-only", () => ({}));

import { requireAdmin } from "./require-admin";

const SERVICE_TOKEN = "654321:service-test-token";
const CLIENT_TOKEN = "123456:client-test-token";
const NOW = new Date("2026-12-15T12:00:00Z");
const ADMIN = { id: 100, first_name: "Анна", last_name: "К" };

const initData = ({
  token = SERVICE_TOKEN,
  user = ADMIN as { id: number; first_name?: string },
  ageSeconds = 60,
  extra = {},
} = {}) =>
  signInitData({ auth_date: String(NOW.getTime() / 1000 - ageSeconds), user: JSON.stringify(user), ...extra }, token);

beforeEach(() => {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", SERVICE_TOKEN);
  vi.stubEnv("TELEGRAM_CLIENT_BOT_TOKEN", CLIENT_TOKEN);
  vi.stubEnv("TELEGRAM_ADMIN_IDS", "100, 101");
  vi.stubEnv("TELEGRAM_COURIER_IDS", "200");
});
afterEach(() => vi.unstubAllEnvs());

describe("requireAdmin", () => {
  it("lets an admin of the service bot in", () => {
    expect(requireAdmin(initData(), NOW)).toEqual({
      ok: true,
      admin: { telegramId: 100, name: "Анна К", startParam: null },
    });
  });

  it("passes the signed start_param through", () => {
    const result = requireAdmin(initData({ extra: { start_param: "lead_1" } }), NOW);
    expect(result).toMatchObject({ ok: true, admin: { startParam: "lead_1" } });
  });

  it("rejects initData of the client bot, even for an admin", () => {
    expect(requireAdmin(initData({ token: CLIENT_TOKEN }), NOW)).toEqual({ ok: false, code: "unauthorized" });
  });

  it.each([undefined, null, "", "hash=1", 42, {}])("rejects missing or malformed initData %j", (raw) => {
    expect(requireAdmin(raw, NOW)).toEqual({ ok: false, code: "unauthorized" });
  });

  it("rejects a tampered user and a stale session", () => {
    const forged = new URLSearchParams(initData({ user: { id: 999, first_name: "X" } }));
    forged.set("user", JSON.stringify(ADMIN));
    expect(requireAdmin(forged.toString(), NOW)).toEqual({ ok: false, code: "unauthorized" });
    expect(requireAdmin(initData({ ageSeconds: 25 * 3600 }), NOW)).toEqual({ ok: false, code: "unauthorized" });
  });

  it.each([
    ["a courier", 200],
    ["a stranger", 999],
  ])("forbids %s", (_, id) => {
    expect(requireAdmin(initData({ user: { id, first_name: "X" } }), NOW)).toEqual({ ok: false, code: "forbidden" });
  });

  it("forbids everyone when the admin list is empty", () => {
    vi.stubEnv("TELEGRAM_ADMIN_IDS", "");
    expect(requireAdmin(initData(), NOW)).toEqual({ ok: false, code: "forbidden" });
  });

  it("fails closed without the bot token", () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(requireAdmin(initData(), NOW)).toEqual({ ok: false, code: "server_error" });
    log.mockRestore();
  });
});
