import type { AdminClient } from "../supabase/admin.ts";
import { LEAD_NOTIFICATION_COLUMNS, type LeadCard, type LeadNotification } from "./notify.ts";
import { NOTE_STATUS, QUESTION_STATUSES, STAGE_FROM, type LeadNoteField, type ManualStage } from "./stages.ts";

// Вопросы с сайта в БД: статус, заметки, клиент, карточка в группе. Права проверяет вызывающий код.

const COLUMNS =
  `${LEAD_NOTIFICATION_COLUMNS}, status, handled_by_name, handled_at, admin_note, decline_reason, client_id, tg_chat_id, tg_message_id, clients(name)` as const;

const LIST_LIMIT = 300;

export type QuestionLead = LeadNotification & {
  status: string;
  handled_by_name: string | null;
  handled_at: string | null;
  admin_note: string | null;
  decline_reason: string | null;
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

/** `unchanged` — статус уже сменил другой админ или повтор; в `lead` то, что сейчас в БД. */
export type StageResult = { code: "ok" | "unchanged"; lead: QuestionLead } | { code: "not_found" };

async function current(db: AdminClient, leadId: string): Promise<StageResult> {
  const lead = await loadQuestionLead(db, leadId);
  return lead ? { code: "unchanged", lead } : { code: "not_found" };
}

/**
 * Условный переход: нажатия двух админов или повтор дают `unchanged` с тем, что в БД.
 * У заявки с клиентом статус уже не меняется. `reason` пишется только с отказом; при возврате
 * «в решение» прежняя причина остаётся и подставится, если откажутся снова.
 */
export async function setQuestionStage(
  db: AdminClient,
  leadId: string,
  stage: ManualStage,
  actor: { id: number; name: string },
  reason: string | null = null,
  now = new Date(),
): Promise<StageResult> {
  const { data, error } = await db
    .from("leads")
    .update({
      status: stage,
      handled_by_tg_id: actor.id,
      handled_by_name: actor.name,
      handled_at: now.toISOString(),
      ...(stage === "declined" ? { decline_reason: reason } : {}),
    })
    .eq("id", leadId)
    .eq("kind", "question")
    .is("client_id", null)
    .in("status", [...STAGE_FROM[stage]])
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data ? { code: "ok", lead: data } : current(db, leadId);
}

/**
 * Заметка правится, пока вопрос «в решении», причина — пока «отказался». Сменил статус
 * другой админ — ничего не пишется, ответ `unchanged` с тем, что в БД.
 */
export async function saveQuestionNote(
  db: AdminClient,
  leadId: string,
  field: LeadNoteField,
  text: string | null,
): Promise<StageResult> {
  const { data, error } = await db
    .from("leads")
    .update(field === "note" ? { admin_note: text } : { decline_reason: text })
    .eq("id", leadId)
    .eq("kind", "question")
    .is("client_id", null)
    .eq("status", NOTE_STATUS[field])
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data ? { code: "ok", lead: data } : current(db, leadId);
}

/** Где лежит карточка заявки (P-53): по этим полям её правят из админки. Сбой не теряет заявку. */
export async function saveLeadCard(db: AdminClient, leadId: string, card: LeadCard): Promise<void> {
  const { error } = await db
    .from("leads")
    .update({ tg_chat_id: card.chatId, tg_message_id: card.messageId })
    .eq("id", leadId);
  if (error) console.error(`[leads] card position not saved for lead ${leadId}:`, error.code);
}
