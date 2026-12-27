"use server";

import { after } from "next/server";
import { cancelBeforeAgreement, confirmPrice, offerPrice, parsePriceOffer } from "../orders/price.ts";
import { loadOrderView } from "../orders/status.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { notifyClientAboutOrder, type ClientNotifyResult } from "../telegram/order-notify.ts";
import { notifyClientAboutPrice } from "../telegram/order-price-client.ts";
import { afterPriceAgreed } from "../telegram/price-effects.ts";
import type { ClientFieldErrors } from "./constants.ts";
import { loadOrderAdminView, type OrderAdminView } from "./order-view.ts";
import { isUuid } from "./start-param.ts";
import { safeErrorText, withAdmin, type AdminError } from "./with-admin.ts";

// Server Actions страницы заказа в админке (ADR-0008 §6): договорная цена. Каждый доступен любому
// запросу из интернета, поэтому каждый — целиком внутри withAdmin. Тест перебирает все экспорты файла.

export type OrderPageState = { status: "ok"; order: OrderAdminView } | AdminError;

export async function loadOrder(initData: string, orderId: string): Promise<OrderPageState> {
  return withAdmin<Exclude<OrderPageState, AdminError>>(initData, "load order", async (db) => {
    const order = isUuid(orderId) ? await loadOrderAdminView(db, orderId) : null;
    return order ? { status: "ok", order } : { status: "error", code: "not_found" };
  });
}

/**
 * Ответ на действие с заказом: заказ как он есть сейчас. `changed: false` — действие не применилось:
 * заказ уже изменили (клиент подтвердил, другой админ назначил цену, заказ отменён).
 * `delivery` — дошла ли цена клиенту (бот и письмо).
 */
export type OrderChangeState =
  | { status: "ok"; order: OrderAdminView; changed: boolean; delivery?: ClientNotifyResult }
  | (AdminError & { fieldErrors?: ClientFieldErrors });

const NOT_FOUND = { status: "error", code: "not_found" } as const;

async function current(db: AdminClient, orderId: string, changed: boolean, delivery?: ClientNotifyResult): Promise<OrderChangeState> {
  const order = await loadOrderAdminView(db, orderId);
  if (!order) return NOT_FOUND;
  return { status: "ok", order, changed, ...(delivery ? { delivery } : {}) };
}

const logAfter = (what: string) => (error: unknown) => console.error(`[clients] ${what} failed:`, safeErrorText(error));

/**
 * Назначить цену (или новую, пока клиент не подтвердил): клиенту — цена с кнопками и письмо. Отправка
 * ждётся: админ должен видеть, дошла ли цена, и позвонить, если бот у клиента заблокирован.
 */
export async function setOrderPrice(initData: string, orderId: string, raw: unknown): Promise<OrderChangeState> {
  return withAdmin<Exclude<OrderChangeState, AdminError>, AdminError & { fieldErrors?: ClientFieldErrors }>(
    initData,
    "set order price",
    async (db, admin) => {
      if (!isUuid(orderId)) return NOT_FOUND;
      const parsed = parsePriceOffer(raw);
      if (!parsed.ok) return { status: "error", code: "validation", fieldErrors: parsed.fieldErrors };

      const actor = { telegramId: admin.telegramId, name: admin.name };
      const result = await offerPrice(db, { orderId, offer: parsed.offer, actor, now: new Date() });
      if (result.code === "not_found") return NOT_FOUND;
      if (result.code === "closed") return current(db, orderId, false);

      const view = await loadOrderView(db, orderId);
      const delivery = view ? await notifyClientAboutPrice(db, view, "offer") : undefined;
      const order = await loadOrderAdminView(db, orderId, view);
      if (!order) return NOT_FOUND;
      return { status: "ok", order, changed: true, ...(delivery ? { delivery } : {}) };
    },
  );
}

/**
 * Подтвердить цену за клиента (договорились по телефону): `price_confirmed_by = 'admin'` и кто.
 * `offerAt` — метка цены, которую админ видел: другую, назначенную за это время, он не подтвердит.
 */
export async function confirmOrderPrice(initData: string, orderId: string, offerAt: number): Promise<OrderChangeState> {
  return withAdmin<Exclude<OrderChangeState, AdminError>>(initData, "confirm order price", async (db, admin) => {
    if (!isUuid(orderId) || !Number.isSafeInteger(offerAt)) return NOT_FOUND;
    const result = await confirmPrice(db, {
      orderId,
      offerAt,
      decider: { by: "admin", telegramId: admin.telegramId },
      now: new Date(),
    });
    if (result.code === "not_found") return NOT_FOUND;
    if (result.code === "ok") {
      // Карточка курьерам, письмо и сообщение клиенту, «цена согласована» админам — после ответа.
      after(() => afterPriceAgreed(db, orderId, admin.name).catch(logAfter("after price agreed")));
    }
    return current(db, orderId, result.code === "ok");
  });
}

/** Отменить заказ до согласования цены; после согласования — кнопкой карточки в группе. */
export async function cancelOrderBeforePrice(initData: string, orderId: string): Promise<OrderChangeState> {
  return withAdmin<Exclude<OrderChangeState, AdminError>>(initData, "cancel order before price", async (db, admin) => {
    if (!isUuid(orderId)) return NOT_FOUND;
    const actor = { telegramId: admin.telegramId, name: admin.name };
    const result = await cancelBeforeAgreement(db, { orderId, actor, now: new Date() });
    if (result.code === "not_found") return NOT_FOUND;
    if (result.code === "ok") {
      after(() =>
        loadOrderView(db, orderId)
          .then((view) => (view ? notifyClientAboutOrder(db, view, "cancelled") : undefined))
          .catch(logAfter("cancel notice")),
      );
    }
    return current(db, orderId, result.code === "ok");
  });
}
