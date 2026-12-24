import type { InlineKeyboardButton, InlineKeyboardMarkup } from "grammy/types";
import { escapeHtml } from "../html.ts";
import { deliverOnce, type DeliveryResult } from "../notifications/deliver.ts";
import { listOrderMedia, mediaLink } from "../orders/media.ts";
import type { PlacedOrder } from "../orders/place-order.ts";
import { loadOrderView } from "../orders/status.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { sendToAdmins } from "./order-admin.ts";
import { CARD_SEPARATOR, clip, paymentLabel } from "./order-messages.ts";

// Договорная цена (P-62): заказ «Задачи» ждёт цену — в чат админов уходит всё, чтобы её назначить.
// Карточки в группе у такого заказа нет, пока цену не согласуют: курьеры его не видят.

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

/** Кнопки-ссылки на файлы заказа; без файлов — без кнопок. */
export function priceRequestKeyboard(links: { photo: string | null; video: string | null }): InlineKeyboardMarkup | undefined {
  const row: InlineKeyboardButton[] = [];
  if (links.photo) row.push({ text: "🖼 Фото", url: links.photo });
  if (links.video) row.push({ text: "🎥 Видео", url: links.video });
  return row.length > 0 ? { inline_keyboard: [row] } : undefined;
}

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
      await sendToAdmins(formatPriceRequest(order), priceRequestKeyboard({ photo, video }));
    },
    new Date(),
    maxAttempts === undefined ? {} : { maxAttempts },
  );
}
