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
