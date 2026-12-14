import type { Agent } from "node:https";
import { afterEach, describe, expect, it, vi } from "vitest";

const constructed: unknown[][] = [];
vi.mock("grammy", async (importOriginal) => {
  const original = await importOriginal<typeof import("grammy")>();
  class Api {
    constructor(...args: unknown[]) {
      constructed.push(args);
    }
  }
  return { ...original, Api };
});

import { TELEGRAM_CLIENT_OPTIONS } from "./api-config";
import { botApi } from "./bot-api";

afterEach(() => {
  vi.unstubAllEnvs();
  constructed.length = 0;
});

describe("Telegram HTTP client", () => {
  it("does not keep idle connections open between requests", () => {
    const agent = (TELEGRAM_CLIENT_OPTIONS.baseFetchConfig as { agent: Agent }).agent;
    expect((agent as Agent & { options: { keepAlive?: boolean } }).options.keepAlive).toBe(false);
  });

  it("is what botApi uses for either bot", () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "1:service");
    vi.stubEnv("TELEGRAM_CLIENT_BOT_TOKEN", "2:client");
    botApi("service");
    botApi("client");
    expect(constructed).toEqual([
      ["1:service", TELEGRAM_CLIENT_OPTIONS],
      ["2:client", TELEGRAM_CLIENT_OPTIONS],
    ]);
  });
});
