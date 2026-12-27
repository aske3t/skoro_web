import type { InlineKeyboardButton, InlineKeyboardMarkup } from "grammy/types";
import { escapeHtml } from "../html.ts";
import { deliverOnce, type DeliveryResult } from "../notifications/deliver.ts";
import { listOrderMedia, mediaLink } from "../orders/media.ts";
import type { PlacedOrder } from "../orders/place-order.ts";
import { formatCzk } from "../orders/price-state.ts";
import { loadOrderView, type OrderView } from "../orders/status.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { orderAdminLink } from "./admin-app-link.ts";
import { sendToAdmins } from "./order-admin.ts";
import { CARD_SEPARATOR, clip, paymentLabel } from "./order-messages.ts";

// Договорная цена (P-62, ADR-0008 §6): заказ ждёт цену — в чат админов уходит всё, чтобы её назначить,
// с кнопкой «Открыть заказ» в админке. Карточки в группе у такого заказа нет, пока цену не согласуют:
// курьеры его не видят. Здесь же — остальные сообщения админам о цене: напоминание, согласие, отмена.

/** Ссылки на фото и видео живут неделю: столько заказ без цены не ждёт. */
export const MEDIA_LINK_TTL_S = 7 * 24 * 60 * 60;

export function formatPriceRequest(order: PlacedOrder): string {
  const phone = order.contactPhone
    ? `, <a href="tel:${escapeHtml(order.contactPhone)}">${escapeHtml(order.contactPhone)}</a>`
    : "";
  const blocks = [
    [
      `💬 <b>Нужна цена: заказ${order.number !== null ? ` №${order.number}` : ""} · ${escapeHtml(order.optionName)}</b>`,
      `Клиент: ${escapeHtml(order.clientName)}`,
      `Контакт: ${escapeHtml(order.contactName)}${phone}`,
    ],
    order.summary.map((line) => `${escapeHtml(line.label)}: ${escapeHtml(clip(line.value))}`),
    [`Оплата: ${escapeHtml(paymentLabel(order.paymentMethod))}`, `ID: ${order.id}`],
  ];
  const text = blocks
    .filter((lines) => lines.length > 0)
    .map((lines) => lines.join("\n"))
    .join(`\n${CARD_SEPARATOR}\n`);
  return `${text}\n\nКурьеры заказ не видят: в группу он уйдёт, когда цену согласуют с клиентом.`;
}

/** «Открыть заказ» в админке и ссылки на файлы заказа; без ссылок — без кнопок. */
export function priceRequestKeyboard(links: {
  open: string | null;
  photo: string | null;
  video: string | null;
}): InlineKeyboardMarkup | undefined {
  const rows: InlineKeyboardButton[][] = [];
  if (links.open) rows.push([{ text: "📝 Открыть заказ", url: links.open }]);
  const files: InlineKeyboardButton[] = [];
  if (links.photo) files.push({ text: "🖼 Фото", url: links.photo });
  if (links.video) files.push({ text: "🎥 Видео", url: links.video });
  if (files.length > 0) rows.push(files);
  return rows.length > 0 ? { inline_keyboard: rows } : undefined;
}

const openKeyboard = (orderId: string): InlineKeyboardMarkup | undefined => priceRequestKeyboard({ open: orderAdminLink(orderId), photo: null, video: null });

const orderTitle = (order: Pick<OrderView, "number" | "optionName" | "clientName">) =>
  `№${order.number ?? "—"} · ${escapeHtml(order.optionName)} · ${escapeHtml(order.clientName)}`;

/** «Нужна цена» — ровно одно сообщение на заказ: из `after()` после заказа, иначе дошлёт обход. */
export async function reportPriceRequest(db: AdminClient, orderId: string, maxAttempts?: number): Promise<DeliveryResult> {
  return deliverOnce(
    db,
    { entity: "order", entityId: orderId, event: "price_request", channel: "telegram" },
    process.env.TELEGRAM_ADMIN_CHAT_ID ?? "",
    async () => {
      const order = await loadOrderView(db, orderId);
      if (!order) throw new Error("order not found");
      const media = await listOrderMedia(db, orderId);
      const link = (kind: string) => {
        const file = media.find((m) => m.kind === kind);
        return file ? mediaLink(db, file.path, MEDIA_LINK_TTL_S) : Promise.resolve(null);
      };
      const [photo, video] = await Promise.all([link("photo"), link("video")]);
      await sendToAdmins(formatPriceRequest(order), priceRequestKeyboard({ open: orderAdminLink(orderId), photo, video }));
    },
    new Date(),
    maxAttempts === undefined ? {} : { maxAttempts },
  );
}

/** Цена не назначена 30 минут (ADR-0008 §6, обход): одно напоминание. */
export function formatPriceReminder(order: OrderView): string {
  return `⏰ <b>Заказ ${orderTitle(order)} ждёт цену больше 30 минут</b>\nКлиент ждёт, курьеры заказ не видят.`;
}

export async function reportPriceReminder(db: AdminClient, order: OrderView, maxAttempts: number): Promise<DeliveryResult> {
  return deliverOnce(
    db,
    { entity: "order", entityId: order.id, event: "price_reminder", channel: "telegram" },
    process.env.TELEGRAM_ADMIN_CHAT_ID ?? "",
    () => sendToAdmins(formatPriceReminder(order), openKeyboard(order.id)),
    new Date(),
    { maxAttempts },
  );
}

/** Цена согласована — заказ ушёл курьерам. `confirmerName` — админ, подтвердивший за клиента. */
export function formatPriceAgreed(order: OrderView, confirmerName: string | null): string {
  const who =
    order.priceDeal.confirmedBy === "admin"
      ? `подтвердил(а) за клиента${confirmerName ? ` ${escapeHtml(confirmerName)}` : " админ"}`
      : "подтвердил клиент";
  const price = order.total === null ? "—" : `${formatCzk(order.total)} Kč`;
  return `✅ <b>Цена согласована: заказ ${orderTitle(order)}</b>\n${price}, ${who}. Заказ передан курьерам.`;
}

export async function reportPriceAgreed(db: AdminClient, order: OrderView, confirmerName: string | null): Promise<DeliveryResult> {
  return deliverOnce(
    db,
    { entity: "order", entityId: order.id, event: "price_agreed_report", channel: "telegram" },
    process.env.TELEGRAM_ADMIN_CHAT_ID ?? "",
    () => sendToAdmins(formatPriceAgreed(order, confirmerName)),
  );
}

/** Клиент отменил заказ до согласования цены — отказался от неё или не дождался (ADR-0008 §6). */
export function formatCancelBeforeAgreement(order: OrderView): string {
  const offered = order.priceDeal.offered;
  if (order.priceDeal.state === "awaiting_confirmation" && offered !== null) {
    return `❌ <b>Клиент отказался от цены ${formatCzk(offered)} Kč</b>: заказ ${orderTitle(order)} отменён.`;
  }
  return `❌ <b>Клиент отменил заказ ${orderTitle(order)}</b>, пока ждал цену.`;
}

export async function reportCancelBeforeAgreement(db: AdminClient, order: OrderView): Promise<DeliveryResult> {
  return deliverOnce(
    db,
    { entity: "order", entityId: order.id, event: "client_cancel_report", channel: "telegram" },
    process.env.TELEGRAM_ADMIN_CHAT_ID ?? "",
    () => sendToAdmins(formatCancelBeforeAgreement(order), openKeyboard(order.id)),
  );
}
