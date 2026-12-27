import { EMAIL_LOGO_CID, EMAIL_LOGO_PNG_BASE64 } from "../email/logo.ts";
import { buildOrderPriceEmail, type PriceEmailEvent } from "../email/order-price.ts";
import { sendEmail } from "../email/resend.ts";
import { deliverOnce } from "../notifications/deliver.ts";
import { offerStamp } from "../orders/price-state.ts";
import type { OrderView } from "../orders/status.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { botApi } from "./bot-api.ts";
import { priceOfferKeyboard, TEXT } from "./client/texts.ts";
import type { ChannelResult, ClientNotifyResult } from "./order-notify.ts";
import { telegramErrorText } from "./telegram-errors.ts";

// Клиенту о договорной цене (ADR-0008 §6): цена с кнопками от клиентского бота и письмо. Каждая
// пара «событие + канал» — ровно один раз через `notifications`. Предложение — своё событие на каждую
// цену (`price_offer:<метка>`): новая цена уходит клиенту, повтор той же — нет.

type Offer = { price: number; note: string | null; stamp: number };

/** Что сообщать: для предложения — назначенная цена, для согласия — записанная. `null` — нечего. */
function offerOf(order: OrderView, event: PriceEmailEvent): Offer | null {
  const deal = order.priceDeal;
  const stamp = offerStamp(deal.setAt);
  const price = event === "offer" ? deal.offered : order.total;
  if (price === null || stamp === null) return null;
  return { price, note: deal.note, stamp };
}

const eventName = (event: PriceEmailEvent, offer: Offer) => (event === "offer" ? `price_offer:${offer.stamp}` : "price_agreed");

/** Сообщение с ценой и кнопками. Ошибку (бот заблокирован) пробрасывает. */
export async function sendPriceOfferMessage(telegramUserId: number, order: Pick<OrderView, "id" | "number">, offer: Offer) {
  await botApi("client").sendMessage(telegramUserId, TEXT.priceOffer(order.number, offer.price, offer.note), {
    reply_markup: priceOfferKeyboard(order.id, offer.stamp),
  });
}

async function viaTelegram(db: AdminClient, order: OrderView, event: PriceEmailEvent, offer: Offer): Promise<ChannelResult> {
  const telegramId = order.contactTelegramId;
  if (telegramId === null) return "skipped";
  // Клиент подтвердил сам — сообщение с кнопками уже исправлено на «подтверждена», второе не нужно.
  if (event === "agreed" && order.priceDeal.confirmedBy === "client") return "skipped";
  const name = eventName(event, offer);
  try {
    return await deliverOnce(db, { entity: "order", entityId: order.id, event: name, channel: "telegram" }, String(telegramId), () =>
      event === "offer"
        ? sendPriceOfferMessage(telegramId, order, offer)
        : botApi("client").sendMessage(telegramId, TEXT.priceAgreedByManager(order.number, offer.price)),
    );
  } catch (error) {
    console.error(`[telegram] order ${order.id} ${name} telegram notification failed:`, telegramErrorText(error));
    return "failed";
  }
}

async function viaEmail(db: AdminClient, order: OrderView, event: PriceEmailEvent, offer: Offer): Promise<ChannelResult> {
  const to = order.contactEmail?.trim();
  if (!to) return "skipped";
  const name = eventName(event, offer);
  try {
    return await deliverOnce(db, { entity: "order", entityId: order.id, event: name, channel: "email" }, to, async () => {
      const sent = await sendEmail({
        to,
        ...buildOrderPriceEmail(order, offer, event),
        idempotencyKey: `order-${name}/${order.id}`,
        attachments: [{ filename: "skoro.png", contentBase64: EMAIL_LOGO_PNG_BASE64, contentId: EMAIL_LOGO_CID }],
      });
      if (!sent.ok) throw new Error(`email ${sent.code}`);
    });
  } catch (error) {
    console.error(`[email] order ${order.id} ${name} email notification failed:`, telegramErrorText(error));
    return "failed";
  }
}

/**
 * Клиенту: `offer` — цена с кнопками «Подтвердить» / «Отказаться» и письмо; `agreed` — письмо (запись
 * согласия) и, если подтвердил админ за клиента, сообщение. Не бросает: цена уже записана.
 */
export async function notifyClientAboutPrice(
  db: AdminClient,
  order: OrderView,
  event: PriceEmailEvent,
): Promise<ClientNotifyResult> {
  const offer = offerOf(order, event);
  if (!offer) return { telegram: "skipped", email: "skipped" };
  const [telegram, email] = await Promise.all([viaTelegram(db, order, event, offer), viaEmail(db, order, event, offer)]);
  return { telegram, email };
}
