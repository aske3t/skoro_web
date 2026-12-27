import { z } from "zod";
import type { Database, Json } from "@/types/database";
import {
  getFormKind,
  type BuyoutValue,
  type FormSummaryContext,
  type FormSummaryLine,
} from "../options/forms/index.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { buyoutFeeOf, type PlacedOrder } from "./place-order.ts";
import { toPriceState, type PriceConfirmedBy, type PriceDeal } from "./price-state.ts";

// Статусы заказа и переходы (ADR-0005 §4). Значения order_status не меняются; каждый переход —
// условный update «из ожидаемого статуса», поэтому повтор нажатия или гонка двух админов дают
// «уже обработан», а не двойной переход. Здесь нет ничего о Telegram: кабинет вызовет то же.

export type OrderStatus = Database["public"]["Enums"]["order_status"];

// ADR-0005 §4 (2026-12-15): отказ курьера — не переход статуса (заказ остаётся `new`, см. `declines.ts`),
// а отмена админом одна для нового и принятого заказа.
export const ORDER_ACTIONS = ["accept", "deliver", "cancel"] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];

/** Событие для клиента: отклонение и отмена — одно событие «отменён». */
export type OrderEvent = "accepted" | "delivered" | "cancelled";

const TRANSITIONS: Record<OrderAction, { from: OrderStatus[]; to: OrderStatus; event: OrderEvent }> = {
  accept: { from: ["new"], to: "in_progress", event: "accepted" },
  deliver: { from: ["in_progress"], to: "delivered", event: "delivered" },
  cancel: { from: ["new", "in_progress"], to: "cancelled", event: "cancelled" },
};

export function eventOfAction(action: OrderAction): OrderEvent {
  return TRANSITIONS[action].event;
}

/** Событие, о котором клиенту сообщают в текущем статусе; у нового заказа его нет. */
export function eventOfStatus(status: OrderStatus): OrderEvent | null {
  switch (status) {
    case "in_progress":
      return "accepted";
    case "delivered":
      return "delivered";
    case "cancelled":
      return "cancelled";
    case "new":
      return null;
  }
}

export type OrderActor = { telegramId: number; name: string };

export type OrderActionResult =
  | { code: "ok" }
  | { code: "already_handled"; status: OrderStatus; handledByName: string | null; acceptedByName: string | null }
  | { code: "not_found" }
  | { code: "error" };

/**
 * Переход статуса от имени курьера или админа. Кто и когда — в колонках ADR-0005 §4.
 * `onlyAcceptedBy` — переход только у заказа, который принял этот человек (курьер отмечает свою доставку).
 */
export async function applyOrderAction(
  db: AdminClient,
  input: { orderId: string; action: OrderAction; actor: OrderActor; now: Date; onlyAcceptedBy?: number },
): Promise<OrderActionResult> {
  const { from, to } = TRANSITIONS[input.action];
  const at = input.now.toISOString();
  const handled = { handled_by_tg_id: input.actor.telegramId, handled_by_name: input.actor.name };
  const stamps =
    to === "in_progress"
      ? { accepted_at: at, accepted_by_tg_id: input.actor.telegramId, accepted_by_name: input.actor.name }
      : to === "delivered"
        ? { delivered_at: at }
        : { cancelled_at: at, cancelled_by: "admin" };

  let query = db
    .from("orders")
    .update({ status: to, ...handled, ...stamps })
    .eq("id", input.orderId)
    .in("status", from);
  if (input.onlyAcceptedBy !== undefined) query = query.eq("accepted_by_tg_id", input.onlyAcceptedBy);
  const updated = await query.select("id").maybeSingle();
  if (updated.error) {
    console.error("[orders] status update failed:", updated.error.message);
    return { code: "error" };
  }
  if (updated.data) return { code: "ok" };

  const current = await db
    .from("orders")
    .select("status, handled_by_name, accepted_by_name")
    .eq("id", input.orderId)
    .maybeSingle();
  if (current.error) {
    console.error("[orders] status read failed:", current.error.message);
    return { code: "error" };
  }
  if (!current.data) return { code: "not_found" };
  return {
    code: "already_handled",
    status: current.data.status,
    handledByName: current.data.handled_by_name,
    acceptedByName: current.data.accepted_by_name,
  };
}

/** Заказ для карточки и уведомлений: собран из БД, поэтому одинаков при первом нажатии и повторе. */
export type OrderView = PlacedOrder & {
  status: OrderStatus;
  acceptedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  /** `client` — отменил клиент, `admin` — админ; `null` — не отменён. */
  cancelledBy: string | null;
  handledByName: string | null;
  contactTelegramId: number | null;
  contactEmail: string | null;
  /** Колонки заказа — для письма клиенту: в нём свои, чешские подписи, а не сводка формы. */
  fromAddress: string | null;
  toAddress: string | null;
  /** `null` — как можно скорее. */
  scheduledFor: string | null;
  /** Кто принял; не перезаписывается, в отличие от `handledByName` (последний нажавший). */
  acceptedByTgId: number | null;
  acceptedByName: string | null;
  /** Когда передан менеджеру (обход заказов); `null` — не передан. */
  escalatedAt: string | null;
  /** Где карточка в группе; `null` — Telegram её не принял (её дошлёт обход). */
  tgChatId: number | null;
  tgMessageId: number | null;
  /** Отказы курьеров, по времени; причина `null` — ещё не указана. */
  declines: OrderDecline[];
  /** Договорная цена (ADR-0008 §6); у обычного заказа — `fixed`. */
  priceDeal: PriceDeal;
};

export type OrderDecline = { courierTgId: number; courierName: string; reason: string | null; createdAt: string };

const VIEW_COLUMNS =
  "id, number, status, price, price_breakdown, form_data, from_address, to_address, scheduled_for, accepted_at, delivered_at, cancelled_at, cancelled_by, " +
  "handled_by_name, accepted_by_tg_id, accepted_by_name, escalated_at, tg_chat_id, tg_message_id, " +
  "price_state, price_offered, price_note, price_set_by_tg_id, price_set_at, price_confirmed_by, price_confirmed_by_tg_id, price_confirmed_at, " +
  "clients(name), client_contacts(name, phone, email, telegram_user_id), " +
  "client_options(custom_name, service_options(name, form_kind)), " +
  "order_declines(courier_tg_id, courier_name, reason, created_at)";

type ViewRow = {
  id: string;
  number: number | null;
  status: OrderStatus;
  price: number | null;
  price_breakdown: Json | null;
  form_data: Json | null;
  from_address: string | null;
  to_address: string | null;
  scheduled_for: string | null;
  accepted_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  handled_by_name: string | null;
  accepted_by_tg_id: number | null;
  accepted_by_name: string | null;
  escalated_at: string | null;
  tg_chat_id: number | null;
  tg_message_id: number | null;
  price_state: string;
  price_offered: number | null;
  price_note: string | null;
  price_set_by_tg_id: number | null;
  price_set_at: string | null;
  price_confirmed_by: string | null;
  price_confirmed_by_tg_id: number | null;
  price_confirmed_at: string | null;
  order_declines: { courier_tg_id: number; courier_name: string; reason: string | null; created_at: string }[] | null;
  clients: { name: string } | null;
  client_contacts: { name: string; phone: string | null; email: string | null; telegram_user_id: number | null } | null;
  client_options: { custom_name: string | null; service_options: { name: string; form_kind: string } | null } | null;
};

// Поля снимка, которые заказ дописывает к форме (place-order.ts). Битые — не повод терять карточку.
// Пункта приёма (P-56) у заказов до него нет — тоже `null`.
const point = z.object({ name: z.string(), address: z.string() }).nullable().catch(null);
const snapshotExtras = z.object({
  pickupLocation: point,
  deliveryLocation: point,
  slot: z.object({ label: z.string() }).nullable().catch(null),
  paymentMethod: z.string().nullable().catch(null),
});

// Разбивка цены нужна только ради комиссии за выкуп; битая или старая — значит, комиссии нет.
const breakdownSchema = z
  .object({ breakdown: z.array(z.object({ amount: z.number(), kind: z.string().optional() })) })
  .nullable()
  .catch(null);

function buyoutFeeOfRow(row: ViewRow): number | null {
  const parsed = breakdownSchema.parse(row.price_breakdown);
  return parsed ? buyoutFeeOf(parsed) : null;
}

function priceDealOf(row: ViewRow): PriceDeal {
  const by = row.price_confirmed_by;
  return {
    state: toPriceState(row.price_state),
    offered: row.price_offered ?? null,
    note: row.price_note ?? null,
    setByTgId: row.price_set_by_tg_id ?? null,
    setAt: row.price_set_at ?? null,
    confirmedBy: by === "client" || by === "admin" ? (by as PriceConfirmedBy) : null,
    confirmedByTgId: row.price_confirmed_by_tg_id ?? null,
    confirmedAt: row.price_confirmed_at ?? null,
  };
}

const pointName = (location: { name: string; address: string } | null) =>
  location ? `${location.name}, ${location.address}` : null;

/** Сводка и выкуп из снимка формы; если вид формы неизвестен или снимок не читается — из колонок заказа. */
function formOf(
  row: ViewRow,
  formKind: string | undefined,
  context: FormSummaryContext,
): { summary: FormSummaryLine[]; buyout: BuyoutValue | null } {
  const form = formKind ? getFormKind(formKind) : null;
  const values = form?.fromSnapshot(row.form_data);
  if (form && values !== null && values !== undefined) {
    return { summary: form.summarize(values, context), buyout: form.buyout(values) };
  }
  return {
    summary: [
      { field: "pickup", label: "Откуда", value: row.from_address ?? "—" },
      { field: "deliveryAddress", label: "Куда", value: row.to_address ?? "—" },
    ],
    buyout: null,
  };
}

export async function loadOrderView(db: AdminClient, orderId: string): Promise<OrderView | null> {
  const { data, error } = await db.from("orders").select(VIEW_COLUMNS).eq("id", orderId).returns<ViewRow[]>().maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const extras = snapshotExtras.safeParse(data.form_data ?? {});
  const { pickupLocation, deliveryLocation, slot, paymentMethod } = extras.success
    ? extras.data
    : { pickupLocation: null, deliveryLocation: null, slot: null, paymentMethod: null };
  const option = data.client_options;
  const { summary, buyout } = formOf(data, option?.service_options?.form_kind, {
    pickupLocationName: pointName(pickupLocation),
    deliveryLocationName: pointName(deliveryLocation),
  });

  return {
    id: data.id,
    number: data.number,
    optionName: option?.custom_name ?? option?.service_options?.name ?? "Заказ",
    clientName: data.clients?.name ?? "—",
    contactName: data.client_contacts?.name ?? "—",
    contactPhone: data.client_contacts?.phone ?? null,
    summary,
    slotLabel: slot?.label ?? "—",
    total: data.price,
    buyoutFee: buyoutFeeOfRow(data),
    buyout,
    paymentMethod: paymentMethod ?? "—",
    status: data.status,
    acceptedAt: data.accepted_at,
    deliveredAt: data.delivered_at,
    cancelledAt: data.cancelled_at,
    cancelledBy: data.cancelled_by,
    handledByName: data.handled_by_name,
    contactTelegramId: data.client_contacts?.telegram_user_id ?? null,
    contactEmail: data.client_contacts?.email ?? null,
    fromAddress: data.from_address,
    toAddress: data.to_address,
    scheduledFor: data.scheduled_for,
    acceptedByTgId: data.accepted_by_tg_id,
    acceptedByName: data.accepted_by_name,
    escalatedAt: data.escalated_at,
    tgChatId: data.tg_chat_id,
    tgMessageId: data.tg_message_id,
    declines: (data.order_declines ?? [])
      .map((d) => ({ courierTgId: d.courier_tg_id, courierName: d.courier_name, reason: d.reason, createdAt: d.created_at }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    priceDeal: priceDealOf(data),
  };
}
