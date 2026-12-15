import type { AdminClient } from "../supabase/admin.ts";
import type { OrderActor } from "./status.ts";

// Отказ курьера от заказа (ADR-0005 §4, ADR-0006 §7). Не переход статуса: заказ остаётся `new` и открыт
// для всех, включая отказавшегося. Одна строка `order_declines` на пару «заказ + курьер».

const UNIQUE_VIOLATION = "23505";
export const DECLINE_REASON_MAX = 1000;

export type DeclineResult = "ok" | "already" | "not_open" | "not_found" | "error";

export async function recordDecline(db: AdminClient, orderId: string, courier: OrderActor): Promise<DeclineResult> {
  const order = await db.from("orders").select("status").eq("id", orderId).maybeSingle();
  if (order.error) {
    console.error("[orders] decline: order read failed:", order.error.message);
    return "error";
  }
  if (!order.data) return "not_found";
  if (order.data.status !== "new") return "not_open";

  const inserted = await db
    .from("order_declines")
    .insert({ order_id: orderId, courier_tg_id: courier.telegramId, courier_name: courier.name });
  if (inserted.error) {
    if (inserted.error.code === UNIQUE_VIOLATION) return "already";
    console.error("[orders] decline insert failed:", inserted.error.message);
    return "error";
  }
  return "ok";
}

/** Где бот попросил причину: ответ курьера на это сообщение и есть причина. */
export async function saveDeclinePrompt(
  db: AdminClient,
  orderId: string,
  courierTgId: number,
  prompt: { chatId: number; messageId: number },
): Promise<void> {
  const { error } = await db
    .from("order_declines")
    .update({ prompt_chat_id: prompt.chatId, prompt_message_id: prompt.messageId })
    .eq("order_id", orderId)
    .eq("courier_tg_id", courierTgId);
  if (error) throw error;
}

export type PendingDecline = {
  id: string;
  orderId: string;
  courierTgId: number;
  courierName: string;
  reason: string | null;
};

export async function findDeclineByPrompt(
  db: AdminClient,
  chatId: number,
  messageId: number,
): Promise<PendingDecline | null> {
  const { data, error } = await db
    .from("order_declines")
    .select("id, order_id, courier_tg_id, courier_name, reason")
    .eq("prompt_chat_id", chatId)
    .eq("prompt_message_id", messageId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    id: data.id,
    orderId: data.order_id,
    courierTgId: data.courier_tg_id,
    courierName: data.courier_name,
    reason: data.reason,
  };
}

/** Причина пишется один раз: условный `update … where reason is null`. `false` — уже была. */
export async function saveDeclineReason(db: AdminClient, declineId: string, reason: string, now: Date): Promise<boolean> {
  const { data, error } = await db
    .from("order_declines")
    .update({ reason: reason.trim().slice(0, DECLINE_REASON_MAX), reason_at: now.toISOString() })
    .eq("id", declineId)
    .is("reason", null)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
