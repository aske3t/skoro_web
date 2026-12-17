import { nextStages, STAGE_LABEL } from "../leads/stages.ts";
import { leadAdminLink } from "./admin-app-link.ts";
import { buildLeadCallback } from "./callback-data.ts";

export const LEAD_BUTTON_TEXT = {
  take: "✅ Взял в работу",
  spam: "🚫 Спам",
  email: "📧 Отправить письмо повторно",
  makeClient: "👤 Сделать клиентом",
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

type LeadButton = { text: string; callback_data: string } | { text: string; url: string };

/**
 * Кнопки вопроса (P-55): статусы, в которые можно перейти, и ссылка в админку, пока клиента нет.
 * Без `TELEGRAM_BOT_USERNAME` или `TELEGRAM_ADMIN_APP_NAME` остаются только статусы.
 */
export function buildQuestionKeyboard(leadId: string, status: string, hasClient: boolean) {
  const rows: LeadButton[][] = [];
  if (!hasClient) {
    const stages = nextStages(status);
    if (stages.length > 0) {
      rows.push(stages.map((stage) => ({ text: STAGE_LABEL[stage], callback_data: buildLeadCallback(stage, leadId) })));
    }
    const url = leadAdminLink(leadId);
    if (url) rows.push([{ text: LEAD_BUTTON_TEXT.makeClient, url }]);
  }
  return { inline_keyboard: rows };
}

/** Кнопки только что пришедшей заявки. */
export function leadKeyboardFor(lead: { id: string; kind: string }) {
  if (lead.kind === "delivery") return buildLeadKeyboard(lead.id);
  if (lead.kind === "question") return buildQuestionKeyboard(lead.id, "new", false);
  return undefined;
}

/** Кнопка под обработанной заявкой, если письмо клиенту не ушло. */
export function buildRetryEmailKeyboard(leadId: string) {
  return {
    inline_keyboard: [[{ text: LEAD_BUTTON_TEXT.email, callback_data: buildLeadCallback("email", leadId) }]],
  };
}
