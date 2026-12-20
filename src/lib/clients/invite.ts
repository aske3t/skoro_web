import { GrammyError } from "grammy";
import type { AdminClient } from "../supabase/admin.ts";
import { botApi } from "../telegram/bot-api.ts";
import { createInvite } from "../telegram/contacts.ts";
import { buildInviteLink, formatInviteMessage, inviteExpiry } from "../telegram/invite.ts";
import { telegramErrorText } from "../telegram/telegram-errors.ts";

export type ContactInviteResult =
  | { status: "sent"; expiresAt: string }
  | { status: "not_configured" | "unavailable" | "no_chat" };

/** Бот не может написать админу: тот ни разу не открывал личку с ботом или заблокировал его. */
function isNoChat(error: unknown): boolean {
  if (!(error instanceof GrammyError)) return false;
  return error.error_code === 403 || (error.error_code === 400 && /chat not found/i.test(error.description));
}

/**
 * «Пригласить» в карточке клиента (ADR-0007 §4): то же приглашение, что `/invite`, ссылкой админу
 * в личку служебного бота. Ссылка в браузер не уходит — токен виден только в Telegram.
 * Новое приглашение отменяет прежнее, даже если сообщение не дошло: повтор после /start даст новое.
 */
export async function sendContactInvite(
  db: AdminClient,
  adminTelegramId: number,
  contactId: string,
  now: Date,
): Promise<ContactInviteResult> {
  const username = process.env.TELEGRAM_CLIENT_BOT_USERNAME?.trim().replace(/^@/, "");
  if (!username) return { status: "not_configured" };

  const invite = await createInvite(db, contactId, now);
  if (!invite.ok) {
    if (invite.code === "error") throw new Error("create invite failed");
    return { status: "unavailable" };
  }

  try {
    await botApi("service").sendMessage(
      adminTelegramId,
      formatInviteMessage(invite.contactName, invite.clientName, buildInviteLink(username, invite.token)),
      { link_preview_options: { is_disabled: true } },
    );
  } catch (error) {
    if (isNoChat(error)) return { status: "no_chat" };
    // В тексте сетевой ошибки бывает адрес запроса с токеном бота.
    throw new Error(`invite message failed: ${telegramErrorText(error)}`);
  }
  return { status: "sent", expiresAt: inviteExpiry(now).toISOString() };
}
