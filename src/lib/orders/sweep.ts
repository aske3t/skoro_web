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
/** Новый заказ, который никто не принял за это время, передаётся менеджеру (ADR-0006 §9, правило 1). */
export const ESCALATE_AFTER_MS = 10 * 60_000;
/** Сколько раз обход пробует сообщить админам о передаче. */
export const ESCALATION_MAX_ATTEMPTS = 5;

/**
 * Обход смотрит только заказы последних суток. Старые непринятые заказы (тестовые или брошенные) не должны
 * разом всплывать в чате админов или досылаться в группу, когда правило включается впервые.
 */
export const ORDER_WINDOW_MS = 24 * 60 * 60_000;

export function cutoff(now: Date, ageMs: number): string {
  return new Date(now.getTime() - ageMs).toISOString();
}

/**
 * Правило 2 — новые заказы без карточки в группе: Telegram её не принял, или `after()` не успел.
 * Только заказы из ботов и кабинета по опциям (`created_via`): старые заказы кабинета карточек не имеют.
 * Только с ценой: `orders.price` пуст, пока договорная цена не согласована (ADR-0008 §6), и такой
 * заказ курьерам не показывается. База общая с Preview: этот фильтр должен быть в `main` раньше,
 * чем в базе появится первый договорной заказ.
 */
export async function findOrdersWithoutCard(db: AdminClient, now: Date, limit = SWEEP_LIMIT): Promise<string[]> {
  const { data, error } = await db
    .from("orders")
    .select("id")
    .eq("status", "new")
    .is("tg_message_id", null)
    .not("created_via", "is", null)
    .not("price", "is", null)
    .lt("created_at", cutoff(now, CARD_RESEND_AFTER_MS))
    .gt("created_at", cutoff(now, ORDER_WINDOW_MS))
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

/**
 * Правило 1, шаг 1 — новые заказы старше 10 минут, ещё не переданные менеджеру. Заказ без цены
 * курьеры не видят (договорная цена не согласована) — «никто не принял» к нему не относится.
 */
export async function findOrdersToEscalate(db: AdminClient, now: Date, limit = SWEEP_LIMIT): Promise<string[]> {
  const { data, error } = await db
    .from("orders")
    .select("id")
    .eq("status", "new")
    .is("escalated_at", null)
    .not("created_via", "is", null)
    .not("price", "is", null)
    .lt("created_at", cutoff(now, ESCALATE_AFTER_MS))
    .gt("created_at", cutoff(now, ORDER_WINDOW_MS))
    .order("created_at")
    .limit(limit);
  if (error) throw error;
  return data.map((row) => row.id);
}

/** Условная отметка «передан менеджеру»: только у нового и ещё не переданного заказа. `false` — успели раньше. */
export async function markEscalated(db: AdminClient, orderId: string, now: Date): Promise<boolean> {
  const { data, error } = await db
    .from("orders")
    .update({ escalated_at: now.toISOString() })
    .eq("id", orderId)
    .eq("status", "new")
    .is("escalated_at", null)
    .not("price", "is", null)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

/**
 * Правило 1, шаг 2 — переданные заказы, о которых админам ещё не сообщили. Отметка и сообщение разделены:
 * если сообщение не ушло, следующий запуск дошлёт его, а не потеряет. Заказ, который уже приняли, не сообщается.
 */
export async function findEscalationsToReport(db: AdminClient, now: Date, limit = SWEEP_LIMIT): Promise<string[]> {
  const candidates = await db
    .from("orders")
    .select("id")
    .eq("status", "new")
    .not("escalated_at", "is", null)
    .gt("escalated_at", cutoff(now, DECLINE_REPORT_WINDOW_MS))
    .order("escalated_at")
    .limit(DECLINE_CANDIDATES_LIMIT);
  if (candidates.error) throw candidates.error;
  if (candidates.data.length === 0) return [];

  const ids = candidates.data.map((row) => row.id);
  const sent = await db
    .from("notifications")
    .select("entity_id")
    .eq("entity", "order")
    .eq("event", "escalated")
    .in("entity_id", ids)
    .not("sent_at", "is", null);
  if (sent.error) throw sent.error;
  const reported = new Set(sent.data.map((n) => n.entity_id));
  return ids.filter((id) => !reported.has(id)).slice(0, limit);
}

/** Сколько раз обход пробует сообщить админам, что заказ ждёт цену. */
export const PRICE_REQUEST_MAX_ATTEMPTS = 5;

/**
 * Правило 4 (P-62) — договорные заказы, которые ждут цену, а сообщения «Нужна цена» в чате админов нет:
 * `after()` не успел или Telegram не принял. Без него заказ так и ждал бы, никому не видный.
 */
export async function findPriceRequestsToSend(db: AdminClient, now: Date, limit = SWEEP_LIMIT): Promise<string[]> {
  const candidates = await db
    .from("orders")
    .select("id")
    .eq("status", "new")
    .eq("price_state", "awaiting_price")
    .lt("created_at", cutoff(now, CARD_RESEND_AFTER_MS))
    .gt("created_at", cutoff(now, ORDER_WINDOW_MS))
    .order("created_at")
    .limit(DECLINE_CANDIDATES_LIMIT);
  if (candidates.error) throw candidates.error;
  if (candidates.data.length === 0) return [];

  const ids = candidates.data.map((row) => row.id);
  const sent = await db
    .from("notifications")
    .select("entity_id")
    .eq("entity", "order")
    .eq("event", "price_request")
    .in("entity_id", ids)
    .not("sent_at", "is", null);
  if (sent.error) throw sent.error;
  const reported = new Set(sent.data.map((n) => n.entity_id));
  return ids.filter((id) => !reported.has(id)).slice(0, limit);
}
