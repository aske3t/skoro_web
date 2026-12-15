import type { AdminClient } from "../supabase/admin.ts";

// Правила обхода заказов раз в минуту (ADR-0006 §9): что найти и когда. Отправка сообщений — в
// `lib/telegram/order-sweep.ts`. Вся правда — в таблицах: пропущенный или повторный запуск ничего
// не ломает, несделанное доделает следующий.

/** Не больше стольких строк на правило за один запуск: обход укладывается в 10 секунд. */
export const SWEEP_LIMIT = 20;
/** Карточку, которой нет в группе дольше минуты, обход досылает (P-49). */
export const CARD_RESEND_AFTER_MS = 60_000;
/** Сколько раз обход пробует дослать карточку, прежде чем бросить. */
export const CARD_MAX_ATTEMPTS = 5;
/** Курьер не ответил причиной за это время — админам уходит «причина не указана». */
export const DECLINE_REASON_WAIT_MS = 5 * 60_000;

export function cutoff(now: Date, ageMs: number): string {
  return new Date(now.getTime() - ageMs).toISOString();
}

/**
 * Правило 2 — новые заказы без карточки в группе: Telegram её не принял, или `after()` не успел.
 * Только заказы из ботов и кабинета по опциям (`created_via`): старые заказы кабинета карточек не имеют.
 */
export async function findOrdersWithoutCard(db: AdminClient, now: Date, limit = SWEEP_LIMIT): Promise<string[]> {
  const { data, error } = await db
    .from("orders")
    .select("id")
    .eq("status", "new")
    .is("tg_message_id", null)
    .not("created_via", "is", null)
    .lt("created_at", cutoff(now, CARD_RESEND_AFTER_MS))
    .order("created_at")
    .limit(limit);
  if (error) throw error;
  return data.map((row) => row.id);
}

export type UnexplainedDecline = { orderId: string; courierTgId: number; courierName: string };

/** Отказы старше суток без причины уже никого не интересуют: окно не даёт им копиться в каждом запуске. */
export const DECLINE_REPORT_WINDOW_MS = 24 * 60 * 60_000;
const DECLINE_CANDIDATES_LIMIT = 100;

/**
 * Правило 3 — отказы без причины старше 5 минут, о которых админам ещё не сообщили. Уже отправленные
 * (`notifications`, событие `decline:<курьер>`) отсекаются здесь, иначе они занимали бы лимит каждого запуска.
 */
export async function findDeclinesWithoutReason(
  db: AdminClient,
  now: Date,
  limit = SWEEP_LIMIT,
): Promise<UnexplainedDecline[]> {
  const candidates = await db
    .from("order_declines")
    .select("order_id, courier_tg_id, courier_name")
    .is("reason", null)
    .lt("created_at", cutoff(now, DECLINE_REASON_WAIT_MS))
    .gt("created_at", cutoff(now, DECLINE_REPORT_WINDOW_MS))
    .order("created_at")
    .limit(DECLINE_CANDIDATES_LIMIT);
  if (candidates.error) throw candidates.error;
  if (candidates.data.length === 0) return [];

  const sent = await db
    .from("notifications")
    .select("entity_id, event")
    .eq("entity", "order")
    .in("entity_id", [...new Set(candidates.data.map((row) => row.order_id))])
    .like("event", "decline:%")
    .not("sent_at", "is", null);
  if (sent.error) throw sent.error;
  const reported = new Set(sent.data.map((n) => `${n.entity_id}/${n.event}`));

  return candidates.data
    .filter((row) => !reported.has(`${row.order_id}/decline:${row.courier_tg_id}`))
    .slice(0, limit)
    .map((row) => ({ orderId: row.order_id, courierTgId: row.courier_tg_id, courierName: row.courier_name }));
}
