import type { Tables } from "@/types/database";
import type { AdminClient } from "../supabase/admin.ts";
import { toPriceState, type PriceState } from "./price-state.ts";
import type { ServiceHours } from "./slot.ts";

export type SlotData = {
  slots: Tables<"delivery_slots">[];
  hours: ServiceHours;
};

/** Слоты и рабочие часы. `null` — прочитать не удалось: решение за вызывающим кодом. */
export async function loadSlotData(db: AdminClient): Promise<SlotData | null> {
  const [slots, config] = await Promise.all([
    db.from("delivery_slots").select("*").order("display_order"),
    db.from("service_config").select("operating_start_minute, operating_end_minute").maybeSingle(),
  ]);
  if (slots.error || config.error || !config.data) {
    console.error("[orders] slot data load failed:", slots.error ?? config.error ?? "no service_config");
    return null;
  }
  return { slots: slots.data, hours: config.data };
}

/** Точка клиента в форме заказа: забора («Откуда») и/или приёма («Куда», своз; P-56). */
export type ClientLocation = { id: string; name: string; address: string; isPickup: boolean; isDropoff: boolean };

/**
 * Точки клиента для «Откуда» и «Куда» и проверки, что выбранная точка — его и нужного типа.
 * Только включённые: отключённую в админке точку не выбрать, а заказ с ней сервер отклонит.
 */
export async function loadClientLocations(db: AdminClient, clientId: string): Promise<ClientLocation[]> {
  const { data, error } = await db
    .from("client_locations")
    .select("id, name, address, is_pickup, is_dropoff")
    .eq("client_id", clientId)
    .eq("active", true)
    .order("created_at");
  if (error) throw error;
  return data.map(({ is_pickup, is_dropoff, ...location }) => ({ ...location, isPickup: is_pickup, isDropoff: is_dropoff }));
}

/** Где лежит карточка заказа в группе: шаг 5 правит её по этим полям. */
export async function saveOrderMessage(
  db: AdminClient,
  orderId: string,
  chatId: number,
  messageId: number,
): Promise<void> {
  const { error } = await db.from("orders").update({ tg_chat_id: chatId, tg_message_id: messageId }).eq("id", orderId);
  if (error) throw error;
}

export type RecentOrder = {
  id: string;
  number: number | null;
  optionName: string | null;
  scheduledFor: string | null;
  status: string;
  price: number | null;
  /** Слаг слота — для правила отмены клиентом (экспресс не отменяется). */
  slotSlug: string | null;
  /** Договорная цена (ADR-0008 §6): состояние и цена, которую назначил менеджер. */
  priceState: PriceState;
  priceOffered: number | null;
};

type RecentOrderRow = {
  id: string;
  number: number | null;
  scheduled_for: string | null;
  status: string;
  price: number | null;
  price_state: string;
  price_offered: number | null;
  client_options: { custom_name: string | null; service_options: { name: string } | null } | null;
  delivery_slots: { slug: string } | null;
};

/** «Мои заказы»: последние заказы клиента (компании, а не одного контакта). */
export async function listRecentOrders(db: AdminClient, clientId: string, limit = 10): Promise<RecentOrder[]> {
  const { data, error } = await db
    .from("orders")
    .select(
      "id, number, scheduled_for, status, price, price_state, price_offered, client_options(custom_name, service_options(name)), delivery_slots(slug)",
    )
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(limit)
    .returns<RecentOrderRow[]>();
  if (error) throw error;

  return data.map((row) => ({
    id: row.id,
    number: row.number,
    optionName: row.client_options?.custom_name ?? row.client_options?.service_options?.name ?? null,
    scheduledFor: row.scheduled_for,
    status: row.status,
    price: row.price,
    slotSlug: row.delivery_slots?.slug ?? null,
    priceState: toPriceState(row.price_state),
    priceOffered: row.price_offered ?? null,
  }));
}
