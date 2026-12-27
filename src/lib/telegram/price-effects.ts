import { deliverOnce, type DeliveryResult } from "../notifications/deliver.ts";
import { listOrderMedia, mediaLink, type OrderMedia } from "../orders/media.ts";
import { saveOrderMessage } from "../orders/queries.ts";
import { CARD_MAX_ATTEMPTS } from "../orders/sweep.ts";
import { loadOrderView, type OrderView } from "../orders/status.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { botApi } from "./bot-api.ts";
import { sendOrderCard } from "./order-messages.ts";
import { MEDIA_LINK_TTL_S, reportPriceAgreed } from "./order-price.ts";
import { notifyClientAboutPrice } from "./order-price-client.ts";
import { telegramErrorText } from "./telegram-errors.ts";

// После согласования договорной цены (ADR-0008 §6, шаг 3): карточка в группу курьерам — дальше
// обычный путь ADR-0005 §4, — клиенту письмо, админам — «цена согласована». Цена уже записана,
// поэтому сбои здесь только логируются; карточку дошлёт обход (правило 2).

/** Сколько Telegram скачивает по ссылке: фото — 5 МБ, видео — 20 МБ. Больше — курьерам ссылка. */
const URL_LIMIT_BYTES: Record<string, number> = { photo: 5 * 1024 * 1024, video: 20 * 1024 * 1024 };
const FILE_LABEL: Record<string, string> = { photo: "🖼 Фото к заказу", video: "🎥 Видео к заказу" };

async function replyWithFile(chatId: number, messageId: number, file: OrderMedia, url: string): Promise<void> {
  const api = botApi("service");
  const reply = { reply_parameters: { message_id: messageId } };
  if (file.size <= (URL_LIMIT_BYTES[file.kind] ?? 0)) {
    try {
      if (file.kind === "photo") await api.sendPhoto(chatId, url, reply);
      else await api.sendVideo(chatId, url, { ...reply, supports_streaming: true });
      return;
    } catch (error) {
      // Telegram не взял файл по ссылке (формат, размер) — курьерам остаётся ссылка.
      console.error(`[telegram] order ${file.kind} by url failed:`, telegramErrorText(error));
    }
  }
  const label = FILE_LABEL[file.kind] ?? "Файл к заказу";
  await api.sendMessage(chatId, label, { ...reply, reply_markup: { inline_keyboard: [[{ text: label, url }]] } });
}

/** Фото и видео заказа из Storage — ответами на карточку (P-62). Сбой одного файла не мешает другому. */
async function sendCardMedia(db: AdminClient, orderId: string, card: { chatId: number; messageId: number }) {
  const media = await listOrderMedia(db, orderId);
  const ordered = [...media].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "photo" ? -1 : 1));
  for (const file of ordered) {
    try {
      const url = await mediaLink(db, file.path, MEDIA_LINK_TTL_S);
      if (url) await replyWithFile(card.chatId, card.messageId, file, url);
    } catch (error) {
      console.error(`[telegram] order ${orderId} ${file.kind} reply failed:`, telegramErrorText(error));
    }
  }
}

/**
 * Карточка заказа в группу и её место в заказе, затем файлы заказа ответами. Для заказа, файлы
 * которого лежат в Storage (договорная цена); у обычного заказа файлов там нет — только карточка.
 */
export async function sendCardWithMedia(db: AdminClient, order: OrderView): Promise<void> {
  const card = await sendOrderCard(order);
  await saveOrderMessage(db, order.id, card.chatId, card.messageId);
  await sendCardMedia(db, order.id, card).catch((error: unknown) => {
    console.error(`[telegram] order ${order.id} media failed:`, telegramErrorText(error));
  });
}

/** Карточка — через `notifications` с тем же событием, что у обхода: дубль не уйдёт, сбой дошлёт обход. */
export async function postOrderCard(db: AdminClient, order: OrderView, maxAttempts = CARD_MAX_ATTEMPTS): Promise<DeliveryResult> {
  return deliverOnce(
    db,
    { entity: "order", entityId: order.id, event: "card", channel: "telegram" },
    process.env.TELEGRAM_CHAT_ID ?? "",
    () => sendCardWithMedia(db, order),
    new Date(),
    { maxAttempts },
  );
}

const log = (what: string) => (error: unknown) => console.error(`[telegram] ${what}:`, telegramErrorText(error));

/** `confirmerName` — админ, подтвердивший за клиента; для подтверждения клиентом — `null`. */
export async function afterPriceAgreed(db: AdminClient, orderId: string, confirmerName: string | null): Promise<void> {
  const order = await loadOrderView(db, orderId);
  if (!order || order.priceDeal.state !== "agreed") return;

  await postOrderCard(db, order).catch(log(`order ${orderId} card after price failed`));
  await notifyClientAboutPrice(db, order, "agreed");
  await reportPriceAgreed(db, order, confirmerName).catch(log(`order ${orderId} price agreed report failed`));
}
