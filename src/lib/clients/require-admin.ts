import "server-only";

import { verifyInitData } from "../telegram/init-data.ts";
import { displayName } from "../telegram/lead-message.ts";
import { isAdminFromEnv } from "../telegram/permissions.ts";
import type { ClientAdminErrorCode } from "./constants.ts";

export type Admin = {
  telegramId: number;
  name: string;
  /** Параметр прямой ссылки (`startapp`), например `lead_<uuid>`. Подписан вместе с остальным. */
  startParam: string | null;
};

export type AdminCheck =
  | { ok: true; admin: Admin }
  | { ok: false; code: Extract<ClientAdminErrorCode, "unauthorized" | "forbidden" | "server_error"> };

/**
 * Единственная граница доступа к данным клиентов (ADR-0007 §2): первая строка каждого Server Action
 * админки, и чтения, и записи. Подпись проверяется токеном служебного бота, поэтому `initData`
 * клиентского бота не подходит. Курьер — `forbidden`.
 */
export function requireAdmin(initData: unknown, now = new Date()): AdminCheck {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.error("[clients] TELEGRAM_BOT_TOKEN is not set");
    return { ok: false, code: "server_error" };
  }

  const verified = verifyInitData(typeof initData === "string" ? initData : "", token, now);
  if (!verified.ok) return { ok: false, code: "unauthorized" };
  const { user, startParam } = verified;
  if (!isAdminFromEnv(user.id)) return { ok: false, code: "forbidden" };

  return {
    ok: true,
    admin: { telegramId: user.id, name: displayName({ ...user, first_name: user.first_name ?? "" }), startParam },
  };
}
