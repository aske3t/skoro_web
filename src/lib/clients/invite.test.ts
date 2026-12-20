import { GrammyError } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fail, fakeSupabase, ok } from "@/test-utils/fake-supabase";

vi.mock("../telegram/bot-api.ts", () => ({ botApi: vi.fn() }));

import { botApi } from "../telegram/bot-api";
import { sendContactInvite } from "./invite";

const NOW = new Date("2026-12-20T12:00:00Z");
const CONTACT_ID = "33333333-3333-4333-8333-333333333333";
const ADMIN_ID = 100;
const sendMessage = vi.fn();
const contact = ok({ name: "Иван", clients: { name: "Цветы", status: "active" } });

const telegramError = (code: number, description: string) =>
  new GrammyError(`Call to 'sendMessage' failed! (${code}: ${description})`, { ok: false, error_code: code, description }, "sendMessage", {});

beforeEach(() => {
  sendMessage.mockReset().mockResolvedValue({});
  vi.mocked(botApi).mockReset().mockReturnValue({ sendMessage } as never);
  vi.stubEnv("TELEGRAM_CLIENT_BOT_USERNAME", "@skoro_client_bot");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sendContactInvite", () => {
  it("sends the /invite message to the admin's private chat from the service bot", async () => {
    const { db } = fakeSupabase([contact]);
    expect(await sendContactInvite(db, ADMIN_ID, CONTACT_ID, NOW)).toEqual({
      status: "sent",
      expiresAt: "2026-12-27T12:00:00.000Z",
    });
    expect(botApi).toHaveBeenCalledWith("service");
    const [chatId, text, options] = sendMessage.mock.calls[0];
    expect(chatId).toBe(ADMIN_ID);
    expect(text).toMatch(/^Приглашение для: Иван \(Цветы\)\n/);
    expect(text).toMatch(/https:\/\/t\.me\/skoro_client_bot\?start=inv_[0-9a-f]{32}$/);
    expect(options).toEqual({ link_preview_options: { is_disabled: true } });
  });

  it("does not touch the database without the client bot username", async () => {
    vi.stubEnv("TELEGRAM_CLIENT_BOT_USERNAME", " ");
    const { db, queries } = fakeSupabase([]);
    expect(await sendContactInvite(db, ADMIN_ID, CONTACT_ID, NOW)).toEqual({ status: "not_configured" });
    expect(queries).toEqual([]);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("answers unavailable for a linked or blocked contact and an inactive client", async () => {
    for (const row of [ok(null), ok({ name: "Иван", clients: { name: "Цветы", status: "blocked" } })]) {
      const { db } = fakeSupabase([row]);
      expect(await sendContactInvite(db, ADMIN_ID, CONTACT_ID, NOW)).toEqual({ status: "unavailable" });
    }
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("throws on a database error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { db } = fakeSupabase([fail("42501")]);
    await expect(sendContactInvite(db, ADMIN_ID, CONTACT_ID, NOW)).rejects.toThrow();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it.each([
    [403, "Forbidden: bot can't initiate conversation with a user"],
    [403, "Forbidden: bot was blocked by the user"],
    [400, "Bad Request: chat not found"],
  ])("answers no_chat when the bot cannot write to the admin (%i %s)", async (code, description) => {
    sendMessage.mockRejectedValue(telegramError(code, description));
    const { db } = fakeSupabase([contact]);
    expect(await sendContactInvite(db, ADMIN_ID, CONTACT_ID, NOW)).toEqual({ status: "no_chat" });
  });

  it("rethrows other Telegram errors without the bot token", async () => {
    sendMessage.mockRejectedValue(new Error("request to https://api.telegram.org/bot123:secret/sendMessage failed"));
    const { db } = fakeSupabase([contact]);
    const error = await sendContactInvite(db, ADMIN_ID, CONTACT_ID, NOW).catch((e: unknown) => e);
    expect(String(error)).not.toContain("secret");
  });
});
