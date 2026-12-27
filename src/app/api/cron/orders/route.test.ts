import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/telegram/order-sweep", () => ({ runOrderSweep: vi.fn() }));

import { runOrderSweep } from "@/lib/telegram/order-sweep";
import { POST } from "./route";

const SECRET = "cron-secret";
const SUMMARY = { escalated: 0, cardsResent: 1, cardsFailed: 0, cardsGivenUp: 0, declinesReported: 0, priceRequestsSent: 0, priceRemindersSent: 0, mediaRemoved: 0 };

const call = (authorization?: string) =>
  POST(
    new Request("https://example.test/api/cron/orders", {
      method: "POST",
      headers: authorization ? { authorization } : {},
    }),
  );

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.mocked(runOrderSweep).mockResolvedValue(SUMMARY);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("POST /api/cron/orders", () => {
  it("runs the sweep with the right secret and returns the summary", async () => {
    const response = await call(`Bearer ${SECRET}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(SUMMARY);
    expect(runOrderSweep).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no header", undefined],
    ["a wrong secret", "Bearer nope"],
    ["the secret without Bearer", SECRET],
    ["another scheme", `Basic ${SECRET}`],
  ])("refuses %s", async (_name, authorization) => {
    expect((await call(authorization)).status).toBe(401);
    expect(runOrderSweep).not.toHaveBeenCalled();
  });

  it("answers 503 when CRON_SECRET is not set", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(503);
    expect(runOrderSweep).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("answers 500 when the sweep fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(runOrderSweep).mockRejectedValue(new Error("db down"));
    const response = await call(`Bearer ${SECRET}`);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "sweep_failed" });
    error.mockRestore();
  });
});
