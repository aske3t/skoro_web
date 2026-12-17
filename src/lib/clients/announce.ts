import { escapeHtml } from "../html.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { refreshQuestionCard } from "../telegram/lead-card.ts";
import { sendToAdmins } from "../telegram/order-admin.ts";
import { telegramErrorText } from "../telegram/telegram-errors.ts";

export type NewClientReport = {
  name: string;
  contacts: number;
  locations: number;
  adminName: string;
  leadId: string | null;
};

/** Сообщение в чат менеджера (ADR-0007 §5): без телефонов, email и адресов. */
export function formatNewClient({ name, contacts, locations, adminName }: NewClientReport): string {
  return `👤 Новый клиент: <b>${escapeHtml(name)}</b>, контактов ${contacts}, точек ${locations}. Создал(а): <b>${escapeHtml(adminName)}</b>`;
}

/** Клиент уже создан, поэтому сбой Telegram только пишется в лог. */
async function attempt(what: string, send: () => Promise<void>): Promise<void> {
  try {
    await send();
  } catch (error) {
    console.error(`[clients] ${what} failed:`, telegramErrorText(error));
  }
}

export async function announceNewClient(db: AdminClient, report: NewClientReport): Promise<void> {
  const { leadId } = report;
  await Promise.all([
    attempt("new client message", () => sendToAdmins(formatNewClient(report))),
    leadId && refreshLead(db, leadId),
  ]);
}

export function refreshLead(db: AdminClient, leadId: string): Promise<void> {
  return attempt(`lead card ${leadId}`, () => refreshQuestionCard(db, leadId));
}
