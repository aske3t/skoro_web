import type { ClientFieldErrors } from "../clients/constants.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { AWAITING_PRICE_STATES, offerStamp, PRICE_NOTE_MAX, type PriceConfirmedBy } from "./price-state.ts";
import type { OrderActor, OrderStatus } from "./status.ts";

// Договорная цена (ADR-0008 §6, P-62): менеджер назначает цену, клиент или админ за него её
// подтверждает, клиент может отказаться. Статус заказа меняет только отказ (`cancelled`), значения
// `order_status` прежние. Каждый шаг — условный update «из ожидаемого состояния»: повтор нажатия,
// кнопка старой цены или гонка двух админов дают ответ «уже обработано», а не двойной переход.
// Здесь нет ничего о Telegram.

/** Как в тарифах: «220», «220,50», пробелы — разделитель тысяч. */
const PRICE_RE = /^\d{1,6}(?:[.,]\d{1,2})?$/;

export type PriceOffer = { price: number; note: string | null };

export type ParsedPriceOffer = { ok: true; offer: PriceOffer } | { ok: false; fieldErrors: ClientFieldErrors };

/** Поля формы цены в админке: `price` — обязательна и больше нуля, `note` — комментарий клиенту. */
export function parsePriceOffer(raw: unknown): ParsedPriceOffer {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const errors: ClientFieldErrors = {};

  const priceText = typeof input.price === "string" ? input.price.replace(/[\s\u00a0]/g, "") : "";
  let price: number | null = null;
  if (!priceText) errors.price = "required";
  else if (!PRICE_RE.test(priceText) || Number(priceText.replace(",", ".")) <= 0) errors.price = "invalid";
  else price = Number(priceText.replace(",", "."));

  const noteText = typeof input.note === "string" ? input.note.trim() : "";
  if (input.note !== undefined && typeof input.note !== "string") errors.note = "invalid";
  else if (noteText.length > PRICE_NOTE_MAX) errors.note = "too_long";

  if (price === null || Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return { ok: true, offer: { price, note: noteText || null } };
}

const AWAITING = [...AWAITING_PRICE_STATES];

async function orderExists(db: AdminClient, orderId: string): Promise<boolean> {
  const { data, error } = await db.from("orders").select("id").eq("id", orderId).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export type OfferResult = { code: "ok"; setAt: string } | { code: "closed" } | { code: "not_found" };

/**
 * Менеджер назначает цену. Пока клиент не подтвердил, цену можно назначить заново: прежняя кнопка
 * клиента перестанет действовать (метка `price_set_at`). После согласования и у отменённого — `closed`.
 */
export async function offerPrice(
  db: AdminClient,
  input: { orderId: string; offer: PriceOffer; actor: OrderActor; now: Date },
): Promise<OfferResult> {
  const setAt = input.now.toISOString();
  const { data, error } = await db
    .from("orders")
    .update({
      price_state: "awaiting_confirmation",
      price_offered: input.offer.price,
      price_note: input.offer.note,
      price_set_by_tg_id: input.actor.telegramId,
      price_set_at: setAt,
    })
    .eq("id", input.orderId)
    .eq("status", "new")
    .in("price_state", AWAITING)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (data) return { code: "ok", setAt };
  return (await orderExists(db, input.orderId)) ? { code: "closed" } : { code: "not_found" };
}

/** Кто решает: клиент — только по своему заказу; админ — по любому. */
export type PriceDecider =
  | { by: "client"; clientId: string; telegramId: number }
  | { by: "admin"; telegramId: number };

export type PriceDecisionResult =
  | { code: "ok"; number: number | null; price: number }
  /** Цена уже согласована: повтор нажатия или админ успел за клиента. */
  | { code: "already_agreed"; number: number | null; price: number | null }
  /** Менеджер назначил другую цену после этой кнопки. */
  | { code: "stale"; number: number | null }
  /** Заказ отменён или цену ещё не назначили. */
  | { code: "closed"; number: number | null }
  | { code: "not_found" };

type DealRow = {
  number: number | null;
  status: OrderStatus;
  price_state: string;
  price: number | null;
  price_offered: number | null;
  price_set_at: string | null;
};

async function readDeal(db: AdminClient, orderId: string, decider: PriceDecider): Promise<DealRow | null> {
  let query = db
    .from("orders")
    .select("number, status, price_state, price, price_offered, price_set_at")
    .eq("id", orderId);
  if (decider.by === "client") query = query.eq("client_id", decider.clientId);
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return data as DealRow | null;
}

/** Можно ли решать по этой цене; `null` — можно. */
function blocked(row: DealRow, offerAt: number): Exclude<PriceDecisionResult, { code: "ok" | "not_found" }> | null {
  if (row.price_state === "agreed") return { code: "already_agreed", number: row.number, price: row.price };
  if (row.status !== "new" || row.price_state !== "awaiting_confirmation" || row.price_offered === null) {
    return { code: "closed", number: row.number };
  }
  if (offerStamp(row.price_set_at) !== offerAt) return { code: "stale", number: row.number };
  return null;
}

/**
 * Подтверждение цены: `price = price_offered`, `agreed`, кто и когда — запись согласия на случай спора.
 * PostgREST не копирует колонку в колонку, поэтому цена читается, а update условен на ту же метку
 * предложения: между чтением и записью менеджер мог назначить другую цену.
 */
export async function confirmPrice(
  db: AdminClient,
  input: { orderId: string; offerAt: number; decider: PriceDecider; now: Date },
): Promise<PriceDecisionResult> {
  const row = await readDeal(db, input.orderId, input.decider);
  if (!row) return { code: "not_found" };
  const stop = blocked(row, input.offerAt);
  if (stop) return stop;

  const confirmedBy: PriceConfirmedBy = input.decider.by;
  let query = db
    .from("orders")
    .update({
      price_state: "agreed",
      price: row.price_offered,
      price_confirmed_by: confirmedBy,
      price_confirmed_by_tg_id: input.decider.telegramId,
      price_confirmed_at: input.now.toISOString(),
    })
    .eq("id", input.orderId)
    .eq("status", "new")
    .eq("price_state", "awaiting_confirmation")
    .eq("price_set_at", row.price_set_at as string);
  if (input.decider.by === "client") query = query.eq("client_id", input.decider.clientId);
  const { data, error } = await query.select("id").maybeSingle();
  if (error) throw error;
  if (data) return { code: "ok", number: row.number, price: row.price_offered as number };
  return raceResult(db, input.orderId, input.offerAt, input.decider);
}

/** Update не прошёл — кто-то успел между чтением и записью: что теперь с заказом. */
async function raceResult(
  db: AdminClient,
  orderId: string,
  offerAt: number,
  decider: PriceDecider,
): Promise<PriceDecisionResult> {
  const now = await readDeal(db, orderId, decider);
  if (!now) return { code: "not_found" };
  return blocked(now, offerAt) ?? { code: "closed", number: now.number };
}

/** Отказ клиента от цены: заказ отменён клиентом (ADR-0008 §6, шаг 3). */
export async function declinePrice(
  db: AdminClient,
  input: { orderId: string; offerAt: number; clientId: string; telegramId: number; now: Date },
): Promise<PriceDecisionResult> {
  const decider: PriceDecider = { by: "client", clientId: input.clientId, telegramId: input.telegramId };
  const row = await readDeal(db, input.orderId, decider);
  if (!row) return { code: "not_found" };
  const stop = blocked(row, input.offerAt);
  if (stop) return stop;

  const { data, error } = await db
    .from("orders")
    .update({ status: "cancelled", cancelled_at: input.now.toISOString(), cancelled_by: "client" })
    .eq("id", input.orderId)
    .eq("client_id", input.clientId)
    .eq("status", "new")
    .eq("price_state", "awaiting_confirmation")
    .eq("price_set_at", row.price_set_at as string)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (data) return { code: "ok", number: row.number, price: row.price_offered as number };
  return raceResult(db, input.orderId, input.offerAt, decider);
}

export type AdminCancelResult = { code: "ok" } | { code: "closed" } | { code: "not_found" };

/**
 * Отмена админом заказа, цена которого не согласована: карточки в группе нет, курьеров нет. После
 * согласования заказ отменяют кнопкой карточки (ADR-0005 §4).
 */
export async function cancelBeforeAgreement(
  db: AdminClient,
  input: { orderId: string; actor: OrderActor; now: Date },
): Promise<AdminCancelResult> {
  const { data, error } = await db
    .from("orders")
    .update({
      status: "cancelled",
      cancelled_at: input.now.toISOString(),
      cancelled_by: "admin",
      handled_by_tg_id: input.actor.telegramId,
      handled_by_name: input.actor.name,
    })
    .eq("id", input.orderId)
    .eq("status", "new")
    .in("price_state", AWAITING)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (data) return { code: "ok" };
  return (await orderExists(db, input.orderId)) ? { code: "closed" } : { code: "not_found" };
}
