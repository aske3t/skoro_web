import { escapeHtml } from "../html.ts";
import { deliverOnce, type DeliveryResult } from "../notifications/deliver.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { botApi } from "./bot-api.ts";

// Сообщения в чат админов (`TELEGRAM_ADMIN_CHAT_ID`, ADR-0006 §7): отказы курьеров, позже — передача
// заказа менеджеру. Каждое — через `notifications`: в чат админов уходит ровно одно сообщение на событие.

export function adminChatId(): string {
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID;
  if (!chatId) throw new Error("TELEGRAM_ADMIN_CHAT_ID is not set");
  return chatId;
}

async function sendToAdmins(text: string): Promise<void> {
  await botApi("service").sendMessage(adminChatId(), text, {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
  });
}

export type DeclineReport = {
  orderId: string;
  orderNumber: number | null;
  optionName: string;
  clientName: string;
  courierTgId: number;
  courierName: string;
  /** `null` — курьер не ответил за 5 минут (это сообщение шлёт обход). */
  reason: string | null;
};

const orderLabel = (r: DeclineReport) =>
  `№${r.orderNumber ?? "—"} · ${escapeHtml(r.optionName)} · ${escapeHtml(r.clientName)}`;

export function formatDeclineReport(r: DeclineReport): string {
  const why = r.reason ? `\nПричина: ${escapeHtml(r.reason)}` : "\nПричина не указана.";
  return `🙅 Курьер <b>${escapeHtml(r.courierName)}</b> отказался от заказа ${orderLabel(r)}${why}`;
}

export function formatLateReason(r: DeclineReport & { reason: string }): string {
  return `Причина отказа <b>${escapeHtml(r.courierName)}</b> от заказа ${orderLabel(r)}: ${escapeHtml(r.reason)}`;
}

/** Отказ — одно сообщение на пару «заказ + курьер»: сразу с причиной или от обхода «причина не указана». */
export async function reportDecline(db: AdminClient, report: DeclineReport): Promise<DeliveryResult> {
  return deliverOnce(
    db,
    { entity: "order", entityId: report.orderId, event: `decline:${report.courierTgId}`, channel: "telegram" },
    process.env.TELEGRAM_ADMIN_CHAT_ID ?? "",
    () => sendToAdmins(formatDeclineReport(report)),
  );
}

/** Причина пришла после «причина не указана» — отдельное короткое сообщение (ADR-0006 §9, правило 3). */
export async function reportLateReason(db: AdminClient, report: DeclineReport & { reason: string }): Promise<DeliveryResult> {
  return deliverOnce(
    db,
    { entity: "order", entityId: report.orderId, event: `decline_reason:${report.courierTgId}`, channel: "telegram" },
    process.env.TELEGRAM_ADMIN_CHAT_ID ?? "",
    () => sendToAdmins(formatLateReason(report)),
  );
}
