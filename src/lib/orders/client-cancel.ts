import type { AdminClient } from "../supabase/admin.ts";
import type { OrderStatus } from "./status.ts";

// Отмена заказа клиентом (ADR-0005 §4, решения владельца 2026-12-14): не экспресс и до доставки больше
// 60 минут — одинаково для нового и принятого заказа. Иначе — только через менеджера.
// Здесь нет ничего о Telegram: кабинет вызовет то же.

export const CLIENT_CANCEL_MIN_LEAD_MS = 60 * 60_000;
const EXPRESS_SLOT = "express";

export type CancelRule = "ok" | "express" | "too_late" | "closed";

export type CancelCandidate = { status: OrderStatus | string; scheduledFor: string | null; slotSlug: string | null };

/** «Как можно скорее» (`scheduled_for` пуст) — всегда экспресс, а экспресс клиент не отменяет никогда. */
export function clientCancelRule(order: CancelCandidate, now: Date): CancelRule {
  if (order.status !== "new" && order.status !== "in_progress") return "closed";
  if (order.scheduledFor === null || order.slotSlug === EXPRESS_SLOT) return "express";
  if (new Date(order.scheduledFor).getTime() - now.getTime() <= CLIENT_CANCEL_MIN_LEAD_MS) return "too_late";
  return "ok";
}

type CancelRow = {
  number: number | null;
  status: OrderStatus;
  scheduled_for: string | null;
  delivery_slots: { slug: string } | null;
};

export type CancelCheck = { number: number | null; rule: CancelRule };

/** Можно ли клиенту отменить свой заказ сейчас. `null` — заказа нет или он чужой. */
export async function checkClientCancel(
  db: AdminClient,
  clientId: string,
  orderId: string,
  now: Date,
): Promise<CancelCheck | null> {
  const { data, error } = await db
    .from("orders")
    .select("number, status, scheduled_for, delivery_slots(slug)")
    .eq("id", orderId)
    .eq("client_id", clientId)
    .returns<CancelRow[]>()
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    number: data.number,
    rule: clientCancelRule(
      { status: data.status, scheduledFor: data.scheduled_for, slotSlug: data.delivery_slots?.slug ?? null },
      now,
    ),
  };
}

export type ClientCancelResult =
  | { code: "ok"; number: number | null }
  | { code: "forbidden"; rule: Exclude<CancelRule, "ok"> }
  | { code: "not_found" };

/**
 * Отмена клиентом: правило проверяется заново в момент подтверждения, затем условный переход из
 * `new` или `in_progress`. Курьер мог принять или доставить заказ, пока клиент думал.
 */
export async function cancelOrderByClient(
  db: AdminClient,
  input: { clientId: string; orderId: string; now: Date },
): Promise<ClientCancelResult> {
  const check = await checkClientCancel(db, input.clientId, input.orderId, input.now);
  if (!check) return { code: "not_found" };
  if (check.rule !== "ok") return { code: "forbidden", rule: check.rule };

  const { data, error } = await db
    .from("orders")
    .update({ status: "cancelled", cancelled_at: input.now.toISOString(), cancelled_by: "client" })
    .eq("id", input.orderId)
    .eq("client_id", input.clientId)
    .in("status", ["new", "in_progress"])
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) return { code: "forbidden", rule: "closed" };
  return { code: "ok", number: check.number };
}
