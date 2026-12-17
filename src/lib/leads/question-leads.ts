import type { AdminClient } from "../supabase/admin.ts";
import { LEAD_NOTIFICATION_COLUMNS, type LeadCard, type LeadNotification } from "./notify.ts";
import { QUESTION_STATUSES, STAGE_FROM, type ManualStage } from "./stages.ts";

// Вопросы с сайта в БД: статус, клиент, карточка в группе. Права проверяет вызывающий код.

const COLUMNS =
  `${LEAD_NOTIFICATION_COLUMNS}, status, handled_by_name, handled_at, client_id, tg_chat_id, tg_message_id, clients(name)` as const;

const LIST_LIMIT = 300;

export type QuestionLead = LeadNotification & {
  status: string;
  handled_by_name: string | null;
  handled_at: string | null;
  client_id: string | null;
  tg_chat_id: number | null;
  tg_message_id: number | null;
  clients: { name: string } | null;
};

export async function loadQuestionLead(db: AdminClient, leadId: string): Promise<QuestionLead | null> {
  const { data, error } = await db.from("leads").select(COLUMNS).eq("id", leadId).eq("kind", "question").maybeSingle();
  if (error) throw error;
  return data;
}

export async function listQuestionLeads(db: AdminClient): Promise<QuestionLead[]> {
  const { data, error } = await db
    .from("leads")
    .select(COLUMNS)
    .eq("kind", "question")
    .in("status", [...QUESTION_STATUSES])
    .order("created_at", { ascending: false })
    .limit(LIST_LIMIT);
  if (error) throw error;
  return data;
}

export type StageResult = { code: "ok" | "unchanged"; lead: QuestionLead } | { code: "not_found" };

/**
 * Условный переход: нажатия двух админов или повтор от Telegram дают `unchanged` с тем, что в БД.
 * У заявки с клиентом статус уже не меняется.
 */
export async function setQuestionStage(
  db: AdminClient,
  leadId: string,
  stage: ManualStage,
  actor: { id: number; name: string },
  now = new Date(),
): Promise<StageResult> {
  const { data, error } = await db
    .from("leads")
    .update({
      status: stage,
      handled_by_tg_id: actor.id,
      handled_by_name: actor.name,
      handled_at: now.toISOString(),
    })
    .eq("id", leadId)
    .eq("kind", "question")
    .is("client_id", null)
    .in("status", [...STAGE_FROM[stage]])
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw error;
  if (data) return { code: "ok", lead: data };

  const current = await loadQuestionLead(db, leadId);
  return current ? { code: "unchanged", lead: current } : { code: "not_found" };
}

/** Где лежит карточка заявки (P-53): по этим полям её правят из админки. Сбой не теряет заявку. */
export async function saveLeadCard(db: AdminClient, leadId: string, card: LeadCard): Promise<void> {
  const { error } = await db
    .from("leads")
    .update({ tg_chat_id: card.chatId, tg_message_id: card.messageId })
    .eq("id", leadId);
  if (error) console.error(`[leads] card position not saved for lead ${leadId}:`, error.code);
}
