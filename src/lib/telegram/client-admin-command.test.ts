import { Bot } from "grammy";
import type { Update, UserFromGetMe } from "grammy/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerClientAdminCommand } from "./client-admin-command";

const ADMIN = 100;
const COURIER = 200;
const STRANGER = 999;
const privateChat = (id: number) => ({ id, type: "private", first_name: "Test" });
const groupChat = { id: -100, type: "supergroup", title: "Заявки" };

async function send(from: number, chat: object = privateChat(from), adminUrl = (path: string): string | null => `https://app.test${path}`) {
  const bot = new Bot("1:test", {
    botInfo: { id: 1, is_bot: true, first_name: "Skoro", username: "skoro_service_bot" } as UserFromGetMe,
  });
  const sent: Record<string, unknown>[] = [];
  bot.api.config.use(async (_prev, _method, payload) => {
    sent.push(payload as Record<string, unknown>);
    return { ok: true, result: {} as never };
  });
  registerClientAdminCommand(bot, { adminUrl });
  await bot.handleUpdate({
    update_id: 1,
    message: {
      message_id: 1,
      date: 0,
      chat,
      from: { id: from, is_bot: false, first_name: "Test" },
      text: "/client",
      entities: [{ type: "bot_command", offset: 0, length: 7 }],
    },
  } as Update);
  expect(sent).toHaveLength(1);
  return sent[0];
}

beforeEach(() => {
  vi.stubEnv("TELEGRAM_ADMIN_IDS", String(ADMIN));
  vi.stubEnv("TELEGRAM_COURIER_IDS", String(COURIER));
});
afterEach(() => vi.unstubAllEnvs());

describe("/client", () => {
  it("gives an admin the Mini App buttons in a private chat", async () => {
    const { reply_markup } = await send(ADMIN);
    expect(reply_markup).toEqual({
      inline_keyboard: [
        [
          { text: "👥 Клиенты", web_app: { url: "https://app.test/tg/admin/clients" } },
          { text: "📋 Заявки", web_app: { url: "https://app.test/tg/admin/leads" } },
        ],
        [{ text: "➕ Новый клиент", web_app: { url: "https://app.test/tg/admin/clients/new" } }],
      ],
    });
  });

  it.each([
    ["a courier", COURIER, undefined],
    ["a stranger", STRANGER, undefined],
    ["a stranger in the group", STRANGER, groupChat],
  ])("refuses %s without buttons", async (_, from, chat) => {
    const reply = await send(from, chat);
    expect(reply.text).toBe("Команда доступна только администраторам.");
    expect(reply.reply_markup).toBeUndefined();
  });

  it("sends an admin from the group to a private chat, without buttons", async () => {
    const reply = await send(ADMIN, groupChat);
    expect(reply.text).toContain("личке");
    expect(reply.reply_markup).toBeUndefined();
  });

  it("says that the app address is not set", async () => {
    const reply = await send(ADMIN, privateChat(ADMIN), () => null);
    expect(reply.text).toContain("APP_URL");
  });
});
