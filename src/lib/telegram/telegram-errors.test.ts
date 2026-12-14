import { GrammyError, HttpError } from "grammy";
import { describe, expect, it, vi } from "vitest";
import { retryOnNetworkError, telegramErrorText } from "./telegram-errors";

const TOKEN = "123456789:AAExampleSecretToken_part-2";

/** Как node-fetch описывает сбой: полный адрес запроса — вместе с токеном. */
function fetchError(reason: string, code: string) {
  return Object.assign(
    new Error(`request to https://api.telegram.org/bot${TOKEN}/sendMessage failed, reason: ${reason}`),
    { name: "FetchError", code },
  );
}

const networkError = () =>
  new HttpError("Network request for 'sendMessage' failed!", fetchError("socket hang up", "ECONNRESET"));

const telegramError = () =>
  new GrammyError(
    "Call to 'sendMessage' failed!",
    { ok: false, error_code: 400, description: "Bad Request: chat not found" },
    "sendMessage",
    {},
  );

describe("telegramErrorText", () => {
  it("adds the cause of a network error without the bot token", () => {
    const text = telegramErrorText(networkError());
    expect(text).toBe("Network request for 'sendMessage' failed! Cause: FetchError ECONNRESET: socket hang up");
    expect(text).not.toContain(TOKEN);
  });

  it("removes a token wherever it appears", () => {
    expect(telegramErrorText(new Error(`oops bot${TOKEN}/getMe`))).toBe("oops bot***/getMe");
    expect(telegramErrorText(`bot${TOKEN}`)).toBe("bot***");
  });

  it("keeps a Telegram error and a plain error as they are", () => {
    const error = telegramError();
    expect(telegramErrorText(error)).toBe(error.message);
    expect(error.message).toContain("400: Bad Request: chat not found");
    expect(telegramErrorText(new Error("db down"))).toBe("db down");
  });
});

describe("retryOnNetworkError", () => {
  it("returns the first result without retrying", async () => {
    const send = vi.fn(async () => "ok");
    expect(await retryOnNetworkError(send)).toBe("ok");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("retries once after a network error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const send = vi.fn().mockRejectedValueOnce(networkError()).mockResolvedValueOnce("ok");
    expect(await retryOnNetworkError(send)).toBe("ok");
    expect(send).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0].join(" ")).not.toContain(TOKEN);
    warn.mockRestore();
  });

  it("gives up after the second network error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const send = vi.fn().mockRejectedValue(networkError());
    await expect(retryOnNetworkError(send)).rejects.toBeInstanceOf(HttpError);
    expect(send).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it.each([
    ["a Telegram error", telegramError()],
    ["any other error", new Error("db down")],
  ])("does not retry %s", async (_name, error) => {
    const send = vi.fn().mockRejectedValue(error);
    await expect(retryOnNetworkError(send)).rejects.toBe(error);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
