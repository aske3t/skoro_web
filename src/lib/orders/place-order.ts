import type { Database, Json } from "@/types/database";
import type { FieldErrorCode } from "../leads/schema.ts";
import { getFormFieldErrors, getFormKind, type BuyoutValue, type FormSummaryLine } from "../options/forms/index.ts";
import { applyPointRoles } from "../options/points.ts";
import { QUOTE_TARIFF_KIND, quoteTariff, tariffExtras, type TariffRequest } from "../pricing/tariffs/index.ts";
import type { Quote } from "../pricing/types.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { loadClientOption, type ClientOption } from "./options.ts";
import { parsePragueLocal } from "./prague-time.ts";
import { loadClientLocations, loadSlotData, type ClientLocation } from "./queries.ts";
import { pickSlotAsap, pickSlotForTime } from "./slot.ts";

// Логика заказа по опции (ADR-0006 §6). Каналы — Mini App, позже кабинет — передают уже проверенный
// контакт: здесь нет ничего о Telegram.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SQL_CODES = ["not_linked", "client_inactive", "option_unavailable"] as const;

export type OrderingContact = {
  id: string;
  name: string;
  phone: string | null;
  clientId: string;
  clientName: string;
  paymentMethod: string;
};

type PriceCode = "slot_past" | "slot_outside_hours" | "tariff_invalid" | "server_error";

export type OrderErrorCode =
  | PriceCode
  | "option_unavailable"
  | "validation"
  | "invalid_time"
  | "not_linked"
  | "client_inactive";

type PricedOk = { ok: true; quote: Quote; slot: { id: string; slug: string; label: string } };
type Priced = PricedOk | { ok: false; code: PriceCode };

/** Слот по времени (Europe/Prague) и цена по тарифу опции — одна функция для превью и заказа. */
async function priceOption(
  db: AdminClient,
  option: ClientOption,
  deliveryAt: Date | null,
  now: Date,
  request: (slotSlug: string) => TariffRequest,
): Promise<Priced> {
  const slotData = await loadSlotData(db);
  if (!slotData) return { ok: false, code: "server_error" };

  const picked = deliveryAt
    ? pickSlotForTime(now, deliveryAt, slotData.slots, slotData.hours)
    : pickSlotAsap(now, slotData.slots, slotData.hours);
  if (!picked.ok) {
    if (picked.code !== "no_slot") return { ok: false, code: picked.code };
    console.error("[orders] no delivery slot fits", { deliveryAt: deliveryAt?.toISOString() ?? "asap" });
    return { ok: false, code: "server_error" };
  }

  const tariff = quoteTariff(option.tariffKind, option.tariffParams, request(picked.slot.slug), {
    slots: slotData.slots,
    optionName: option.name,
  });
  if (!tariff.ok) return { ok: false, code: "tariff_invalid" };
  return { ok: true, quote: tariff.quote, slot: picked.slot };
}

/** Комиссия за выкуп из разбивки цены (ADR-0008 §3); `null` — заказ без выкупа. */
export function buyoutFeeOf(quote: { breakdown: readonly { amount: number; kind?: string }[] }): number | null {
  return quote.breakdown.find((line) => line.kind === "buyout_fee")?.amount ?? null;
}

export type PreviewInput = {
  contact: OrderingContact;
  clientOptionId: string;
  deliveryMode: string;
  deliveryAt: string;
  pickupLocationId: string;
  /** Клиент отметил «Выкуп»: цена — с комиссией. */
  buyout: boolean;
  now: Date;
};

export type PreviewResult =
  | { ok: true; total: number; slotLabel: string; buyoutFee: number | null }
  | { ok: false; code: PriceCode | "option_unavailable" | "invalid_time" };

/**
 * Превью цены для формы. Принадлежность точки не проверяется: в `byLocation` есть только точки
 * этого клиента, чужая точка просто даст цену по умолчанию. Заказ проверяет точку строго.
 */
export async function previewPrice(db: AdminClient, input: PreviewInput): Promise<PreviewResult> {
  const option = await loadClientOption(db, input.contact.clientId, input.clientOptionId);
  if (!option) return { ok: false, code: "option_unavailable" };

  let deliveryAt: Date | null = null;
  if (input.deliveryMode === "at") {
    deliveryAt = parsePragueLocal(input.deliveryAt);
    if (!deliveryAt) return { ok: false, code: "invalid_time" };
  }
  const locationId = UUID_RE.test(input.pickupLocationId) ? input.pickupLocationId.toLowerCase() : null;

  const priced = await priceOption(db, option, deliveryAt, input.now, (slotSlug) => ({
    slotSlug,
    locationId,
    buyout: input.buyout,
  }));
  if (!priced.ok) return priced;
  return { ok: true, total: priced.quote.total, slotLabel: priced.slot.label, buyoutFee: buyoutFeeOf(priced.quote) };
}

export type PlaceOrderInput = {
  contact: OrderingContact;
  clientOptionId: string;
  rawForm: Record<string, string>;
  createdVia: "bot" | "web";
  now: Date;
};

/** Всё, что нужно уведомлениям о новом заказе. */
export type PlacedOrder = {
  id: string;
  number: number | null;
  optionName: string;
  clientName: string;
  contactName: string;
  contactPhone: string | null;
  summary: FormSummaryLine[];
  /** «—» у заказа без слота (договорная цена). */
  slotLabel: string;
  /**
   * Цена услуги, комиссия за выкуп включена. Сумма выкупа в неё не входит.
   * `null` — договорная цена (P-62): заказ ждёт цену от менеджера.
   */
  total: number | null;
  buyoutFee: number | null;
  buyout: BuyoutValue | null;
  paymentMethod: string;
};

export type PlaceOrderResult =
  | { ok: true; order: PlacedOrder }
  | { ok: false; code: OrderErrorCode; fieldErrors?: Record<string, FieldErrorCode>; optionName?: string };

// Сгенерированные типы не знают, что параметры функции принимают null: у договорной цены (P-62)
// нет ни цены, ни разбивки, ни слота.
type OrderArgs = Database["public"]["Functions"]["create_option_order"]["Args"];
type NegotiableOrderArgs = Omit<OrderArgs, "p_price" | "p_price_breakdown" | "p_slot_id"> & {
  p_price: number | null;
  p_price_breakdown: Json | null;
  p_slot_id: string | null;
};

/**
 * Заказ: опция клиента → форма → точки клиента → слот → тариф → `create_option_order`.
 * Сумма из браузера не принимается: цену считает сервер (ADR-0004). У тарифа `quote` цены нет вовсе:
 * её назначит менеджер (P-62), слот не выбирается.
 */
export async function placeOrder(db: AdminClient, input: PlaceOrderInput): Promise<PlaceOrderResult> {
  const { contact } = input;

  const option = await loadClientOption(db, contact.clientId, input.clientOptionId);
  const form = option && getFormKind(option.formKind);
  if (!option || !form) return { ok: false, code: "option_unavailable" };

  const parsed = form.schema.safeParse(input.rawForm);
  if (!parsed.success) return { ok: false, code: "validation", fieldErrors: getFormFieldErrors(parsed.error) };
  let values = parsed.data;

  // Выкуп — только если тариф клиента его предусматривает, и не больше лимита (ADR-0008 §4).
  const buyout = form.buyout(values);
  if (buyout) {
    const extras = tariffExtras(option.tariffKind, option.tariffParams);
    if (!extras) return { ok: false, code: "tariff_invalid", optionName: option.name };
    if (!extras.buyout) return { ok: false, code: "validation", fieldErrors: { buyout: "invalid" } };
    if (buyout.amount > extras.buyout.limit) {
      return { ok: false, code: "validation", fieldErrors: { buyoutAmount: "too_large" } };
    }
  }

  // Точка должна быть этого клиента и с нужной ролью в этой услуге: в «Откуда» — забор, в «Куда» — приём
  // (P-56; роли услуги — P-59).
  const pickupId = form.pickupLocationId(values);
  const deliveryId = form.deliveryLocationId(values);
  const locations =
    pickupId || deliveryId ? applyPointRoles(option.formDefaults, await loadClientLocations(db, contact.clientId)) : [];
  const location = pickupId ? (locations.find((l) => l.id === pickupId && l.isPickup) ?? null) : null;
  const dropoff = deliveryId ? (locations.find((l) => l.id === deliveryId && l.isDropoff) ?? null) : null;
  const pointErrors: Record<string, FieldErrorCode> = {};
  if (pickupId && !location) pointErrors.pickupLocationId = "invalid";
  if (deliveryId && !dropoff) pointErrors.deliveryLocationId = "invalid";
  if (Object.keys(pointErrors).length > 0) return { ok: false, code: "validation", fieldErrors: pointErrors };

  // Маршрут «Задачи» (P-62): любая включённая точка клиента, роли точек здесь не действуют.
  if (form.attachLocations) {
    const attached = form.attachLocations(values, await loadClientLocations(db, contact.clientId));
    if (!attached.ok) return { ok: false, code: "validation", fieldErrors: attached.fieldErrors };
    values = attached.values;
  }
  const timeErrors = form.checkTimes?.(values, input.now) ?? {};
  if (Object.keys(timeErrors).length > 0) return { ok: false, code: "validation", fieldErrors: timeErrors };

  const deliveryAt = form.deliveryAt(values);
  let priced: PricedOk | null = null;
  if (option.tariffKind !== QUOTE_TARIFF_KIND) {
    const result = await priceOption(db, option, deliveryAt, input.now, (slotSlug) =>
      form.toTariffRequest(values, slotSlug),
    );
    if (!result.ok) return { ok: false, code: result.code, optionName: option.name };
    priced = result;
  }

  const columns = form.orderColumns(values, {
    pickupAddress: location?.address ?? null,
    deliveryAddress: dropoff?.address ?? null,
  });
  // В снимок — только то, что нужно карточке: тип точки в заказе не хранится.
  const pointOf = (point: ClientLocation | null) => point && { id: point.id, name: point.name, address: point.address };
  const formData = {
    ...(form.snapshot(values) as Record<string, Json | undefined>),
    pickupLocation: pointOf(location),
    deliveryLocation: pointOf(dropoff),
    slot: priced && { slug: priced.slot.slug, label: priced.slot.label },
    paymentMethod: contact.paymentMethod,
  };

  const args: NegotiableOrderArgs = {
    p_contact_id: contact.id,
    p_client_option_id: option.id,
    p_created_via: input.createdVia,
    p_form_data: formData,
    p_price: priced?.quote.total ?? null,
    p_price_breakdown: priced ? (priced.quote as unknown as Json) : null,
    p_tariff_kind: option.tariffKind,
    p_slot_id: priced?.slot.id ?? null,
    p_from_address: columns.fromAddress,
    p_to_address: columns.toAddress,
    p_scheduled_for: deliveryAt?.toISOString(),
    p_recipient_contact: columns.recipientContact ?? undefined,
    p_comment: columns.comment ?? undefined,
  };
  const { data, error } = await db.rpc("create_option_order", args as OrderArgs);

  if (error) {
    const code = SQL_CODES.find((c) => c === error.message);
    if (code) return { ok: false, code };
    console.error("[orders] create_option_order failed:", error.message);
    return { ok: false, code: "server_error" };
  }

  return {
    ok: true,
    order: {
      id: data.id,
      number: data.number,
      optionName: option.name,
      clientName: contact.clientName,
      contactName: contact.name,
      contactPhone: contact.phone,
      summary: form.summarize(values, {
        pickupLocationName: location ? `${location.name}, ${location.address}` : null,
        deliveryLocationName: dropoff ? `${dropoff.name}, ${dropoff.address}` : null,
      }),
      slotLabel: priced?.slot.label ?? "—",
      total: priced?.quote.total ?? null,
      buyoutFee: priced ? buyoutFeeOf(priced.quote) : null,
      buyout,
      paymentMethod: contact.paymentMethod,
    },
  };
}
