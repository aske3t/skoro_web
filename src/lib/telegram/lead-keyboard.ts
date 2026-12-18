import { leadAdminLink } from "./admin-app-link.ts";
import { buildLeadCallback } from "./callback-data.ts";

export const LEAD_BUTTON_TEXT = {
  take: "✅ Взял в работу",
  spam: "🚫 Спам",
  email: "📧 Отправить письмо повторно",
  openLead: "📋 Открыть заявку",
} as const;

/** Кнопки под уведомлением о заявке. */
export function buildLeadKeyboard(leadId: string) {
  return {
    inline_keyboard: [
      [
        { text: LEAD_BUTTON_TEXT.take, callback_data: buildLeadCallback("take", leadId) },
        { text: LEAD_BUTTON_TEXT.spam, callback_data: buildLeadCallback("spam", leadId) },
      ],
    ],
  };
}

/**
 * Кнопка вопроса (P-55): карточка заявки в админке, там статусы, заметки и «Сделать клиентом».
 * Статусов в группе нет: заметку и причину отказа кнопкой не ввести. Одна и та же при любом статусе.
 * Без `TELEGRAM_BOT_USERNAME` или `TELEGRAM_ADMIN_APP_NAME` кнопок нет.
 */
export function buildQuestionKeyboard(leadId: string) {
  const url = leadAdminLink(leadId);
  return { inline_keyboard: url ? [[{ text: LEAD_BUTTON_TEXT.openLead, url }]] : [] };
}

/** Кнопки только что пришедшей заявки. */
export function leadKeyboardFor(lead: { id: string; kind: string }) {
  if (lead.kind === "delivery") return buildLeadKeyboard(lead.id);
  if (lead.kind === "question") return buildQuestionKeyboard(lead.id);
  return undefined;
}

/** Кнопка под обработанной заявкой, если письмо клиенту не ушло. */
export function buildRetryEmailKeyboard(leadId: string) {
  return {
    inline_keyboard: [[{ text: LEAD_BUTTON_TEXT.email, callback_data: buildLeadCallback("email", leadId) }]],
  };
}
