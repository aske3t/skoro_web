import "server-only";

import { createAdminClient, type AdminClient } from "../supabase/admin.ts";
import type { ClientAdminErrorCode } from "./constants.ts";
import { requireAdmin, type Admin } from "./require-admin.ts";

export type AdminError = { status: "error"; code: ClientAdminErrorCode };

/**
 * В лог — код ошибки базы, а не текст: в тексте и `details` бывают значения полей, то есть данные
 * клиента (ADR-0007 §2). У остальных ошибок (сеть, код) значений нет, их текст нужен для разбора.
 */
export function safeErrorText(error: unknown): string {
  if (!error || typeof error !== "object") return "unknown error";
  const { code, message } = error as { code?: unknown; message?: unknown };
  // P0001 — `raise exception` наших функций: текст постоянный («option_unavailable»), данных в нём нет.
  if (code === "P0001") return `db error P0001 ${String(message)}`;
  if (typeof code === "string" && code) return `db error ${code}`;
  return typeof message === "string" ? message : "unknown error";
}

/**
 * Обёртка каждого Server Action админки. Клиент базы с полными правами создаётся только после
 * проверки админа и попадает к обработчику аргументом: до проверки обратиться к данным нечем.
 */
export async function withAdmin<T extends { status: "ok" }, E extends AdminError = AdminError>(
  initData: unknown,
  what: string,
  handler: (db: AdminClient, admin: Admin) => Promise<T | E>,
): Promise<T | E | AdminError> {
  const check = requireAdmin(initData);
  if (!check.ok) return { status: "error", code: check.code };
  try {
    return await handler(createAdminClient(), check.admin);
  } catch (error) {
    console.error(`[clients] ${what} failed:`, safeErrorText(error));
    return { status: "error", code: "server_error" };
  }
}
