import type { InlineKeyboardMarkup } from "grammy/types";
import { escapeHtml } from "../html.ts";
import { deliverOnce, type DeliveryResult } from "../notifications/deliver.ts";
import { formatPragueDateTime } from "../orders/prague-time.ts";
import type { OrderView } from "../orders/status.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { botApi } from "./bot-api.ts";

// Сообщения в чат админов (`TELEGRAM_ADMIN_CHAT_ID`, ADR-0006 §7): отказы курьеров и передача
// заказа менеджеру. Каждое — через `notifications`: в чат админов уходит ровно одно сообщение на событие.

export function adminChatId(): string {
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID;
  if (!chatId) throw new Error("TELEGRAM_ADMIN_CHAT_ID is not set");
  return chatId;
}

export async function sendToAdmins(text: string, replyMarkup?: InlineKeyboardMarkup): Promise<void> {
  await botApi("service").sendMessage(adminChatId(), text, {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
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

/** Ссылка на сообщение в супергруппе: `-100<id>` → `https://t.me/c/<id>/<сообщение>`; для обычной группы ссылки нет. */
export function messageLink(chatId: number | null, messageId: number | null): string | null {
  if (chatId === null || messageId === null) return null;
  const id = String(chatId);
  return id.startsWith("-100") ? `https://t.me/c/${id.slice(4)}/${messageId}` : null;
}

/** Передача менеджеру (ADR-0006 §7): всё, чтобы найти курьера и позвонить клиенту. */
export function formatEscalation(order: OrderView): string {
  const phone = order.contactPhone
    ? `<a href="tel:${escapeHtml(order.contactPhone)}">${escapeHtml(order.contactPhone)}</a>`
    : "телефона нет";
  const email = order.contactEmail ? ` · ${escapeHtml(order.contactEmail)}` : "";
  const created = order.escalatedAt ? ` · передан ${formatPragueDateTime(new Date(order.escalatedAt))}` : "";
  const lines = [
    `⏰ <b>Заказ №${order.number ?? "—"} не принят за 10 минут</b>${created}`,
    `${escapeHtml(order.optionName)} · ${escapeHtml(order.slotLabel)} · ${order.total === null ? "цена не согласована" : `${order.total} Kč`}`,
    `Клиент: ${escapeHtml(order.clientName)}`,
    `Контакт: ${escapeHtml(order.contactName)}, ${phone}${email}`,
    ...order.summary.map((line) => `${escapeHtml(line.label)}: ${escapeHtml(line.value)}`),
  ];
  if (order.declines.length > 0) {
    lines.push("Отказы:");
    for (const d of order.declines) lines.push(`• ${escapeHtml(d.courierName)} — ${d.reason ? escapeHtml(d.reason) : "причина не указана"}`);
  }
  const link = messageLink(order.tgChatId, order.tgMessageId);
  if (order.tgMessageId === null) lines.push("⚠️ Карточка в группу «Заявки» не дошла: курьеры заказ не видят.");
  else if (link) lines.push(`<a href="${link}">Карточка в группе</a>`);
  return lines.join("\n");
}

export async function reportEscalation(db: AdminClient, order: OrderView, maxAttempts: number): Promise<DeliveryResult> {
  return deliverOnce(
    db,
    { entity: "order", entityId: order.id, event: "escalated", channel: "telegram" },
    process.env.TELEGRAM_ADMIN_CHAT_ID ?? "",
    () => sendToAdmins(formatEscalation(order)),
    new Date(),
    { maxAttempts },
  );
}

/** Переданный менеджеру заказ всё же приняли — админам, чтобы перестали искать курьера. */
export async function reportEscalationAccepted(db: AdminClient, order: OrderView): Promise<DeliveryResult> {
  const who = order.acceptedByName ? `: <b>${escapeHtml(order.acceptedByName)}</b>` : "";
  return deliverOnce(
    db,
    { entity: "order", entityId: order.id, event: "escalation_accepted", channel: "telegram" },
    process.env.TELEGRAM_ADMIN_CHAT_ID ?? "",
    () => sendToAdmins(`✅ Заказ №${order.number ?? "—"} принят${who}`),
  );
}
