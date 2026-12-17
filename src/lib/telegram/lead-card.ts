import { escapeHtml } from "../html.ts";
import { formatLeadMessage } from "../leads/notify.ts";
import { loadQuestionLead, type QuestionLead } from "../leads/question-leads.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { botApi } from "./bot-api.ts";
import { buildQuestionKeyboard } from "./lead-keyboard.ts";
import { formatStageNote } from "./lead-message.ts";

/** Карточка вопроса собирается из БД: одинакова после кнопки в группе и после правки в админке. */
export function buildQuestionCard(lead: QuestionLead) {
  const notes = [
    lead.clients && `👤 Клиент: <b>${escapeHtml(lead.clients.name)}</b>`,
    formatStageNote(lead.status, lead.handled_by_name, lead.handled_at),
  ].filter(Boolean);
  return {
    text: formatLeadMessage(lead, notes.length > 0 ? notes.join("\n") : undefined),
    options: {
      parse_mode: "HTML" as const,
      link_preview_options: { is_disabled: true },
      reply_markup: buildQuestionKeyboard(lead.id, lead.status, lead.client_id !== null),
    },
  };
}

/** Пересобирает карточку в группе после изменения из админки. Где она лежит, неизвестно — не делает ничего. */
export async function refreshQuestionCard(db: AdminClient, leadId: string): Promise<void> {
  const lead = await loadQuestionLead(db, leadId);
  if (!lead || lead.tg_chat_id === null || lead.tg_message_id === null) return;
  const card = buildQuestionCard(lead);
  await botApi("service").editMessageText(lead.tg_chat_id, lead.tg_message_id, card.text, card.options);
}
