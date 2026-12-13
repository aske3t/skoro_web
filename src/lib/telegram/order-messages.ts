import { InputFile } from "grammy";
import { escapeHtml } from "../html.ts";
import type { PhotoUpload } from "../leads/photo.ts";
import type { NotificationState } from "../notifications/deliver.ts";
import type { PlacedOrder } from "../orders/place-order.ts";
import { formatPragueDateTime } from "../orders/prague-time.ts";
import { eventOfStatus, type OrderEvent, type OrderStatus, type OrderView } from "../orders/status.ts";
import { botApi } from "./bot-api.ts";
import { TEXT as CLIENT_TEXT } from "./client/texts.ts";
import { buildOrderCallback, type OrderCallbackAction } from "./order-callback.ts";
import { retryOnNetworkError, telegramErrorText } from "./telegram-errors.ts";

// Сообщения о заказе: карточка в группу «Заявки» шлёт и обрабатывает служебный бот,
// клиенту пишет клиентский (ADR-0006 §4, §6, §7).

const PAYMENT_LABEL: Record<string, string> = {
  invoice: "по счёту",
  cash: "наличными",
};

const PHOTO_EXTENSION: Record<PhotoUpload["type"], string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

// Лимит текста Telegram — 4096 символов; длинное поле (комментарий до 4000) режем.
const VALUE_MAX = 1000;

export const ORDER_BUTTON_TEXT = {
  accept: "✅ Принять",
  decline: "❌ Отклонить",
  deliver: "📦 Доставлен",
  cancel: "🚫 Отменить",
  notify: "🔁 Повторить сообщение клиенту",
} as const satisfies Record<OrderCallbackAction, string>;

// Кнопки по статусу: новый — принять или отклонить, принятый — доставлен или отменить.
const STATUS_BUTTONS: Record<OrderStatus, OrderCallbackAction[]> = {
  new: ["accept", "decline"],
  in_progress: ["deliver", "cancel"],
  delivered: [],
  cancelled: [],
};

function clip(value: string): string {
  const chars = Array.from(value);
  return chars.length > VALUE_MAX ? `${chars.slice(0, VALUE_MAX).join("")}…` : value;
}

/** `notes` — готовый HTML (вызывающий экранирует сам), дописывается под карточкой. */
export function formatOrderCard(order: PlacedOrder, notes: string[] = []): string {
  const phone = order.contactPhone
    ? `, <a href="tel:${escapeHtml(order.contactPhone)}">${escapeHtml(order.contactPhone)}</a>`
    : "";
  const card = [
    `<b>Новый заказ${order.number !== null ? ` №${order.number}` : ""} · ${escapeHtml(order.optionName)}</b>`,
    `Клиент: ${escapeHtml(order.clientName)}`,
    `Контакт: ${escapeHtml(order.contactName)}${phone}`,
    ...order.summary.map((line) => `${escapeHtml(line.label)}: ${escapeHtml(clip(line.value))}`),
    `Слот: ${escapeHtml(order.slotLabel)} · Цена: ${order.total} Kč`,
    `Оплата: ${escapeHtml(PAYMENT_LABEL[order.paymentMethod] ?? order.paymentMethod)}`,
    `ID: ${order.id}`,
  ].join("\n");
  return notes.length > 0 ? `${card}\n\n${notes.join("\n")}` : card;
}

export function buildOrderKeyboard(orderId: string, status: OrderStatus = "new", retry = false) {
  const rows = [];
  const actions = STATUS_BUTTONS[status];
  if (actions.length > 0) {
    rows.push(actions.map((action) => ({ text: ORDER_BUTTON_TEXT[action], callback_data: buildOrderCallback(action, orderId) })));
  }
  if (retry) {
    rows.push([{ text: ORDER_BUTTON_TEXT.notify, callback_data: buildOrderCallback("notify", orderId) }]);
  }
  return { inline_keyboard: rows };
}

/** Строки «кто и когда»: время у каждого шага, имя — у последнего (одна пара `handled_by_*`). */
export function orderStatusNotes(order: OrderView): string[] {
  const by = (status: OrderStatus) =>
    order.status === status && order.handledByName ? `: <b>${escapeHtml(order.handledByName)}</b>` : "";
  const at = (iso: string) => formatPragueDateTime(new Date(iso));

  const notes: string[] = [];
  if (order.acceptedAt) notes.push(`✅ Принят${by("in_progress")} · ${at(order.acceptedAt)}`);
  if (order.deliveredAt) notes.push(`📦 Доставлен${by("delivered")} · ${at(order.deliveredAt)}`);
  if (order.cancelledAt) {
    // Отмена до принятия — отклонение, после — отмена.
    notes.push(`${order.acceptedAt ? "🚫 Отменён" : "❌ Отклонён"}${by("cancelled")} · ${at(order.cancelledAt)}`);
  }
  return notes;
}

export type ClientMessageState = "sent" | "pending" | "not_linked" | "none";

/** Дошло ли до клиента сообщение о текущем статусе. `pending` — не ушло, нужна кнопка повтора. */
export function clientMessageState(order: OrderView, notifications: NotificationState[]): ClientMessageState {
  const event = eventOfStatus(order.status);
  if (!event) return "none";
  const row = notifications.find((n) => n.event === event && n.channel === "telegram");
  if (row?.sentAt) return "sent";
  if (order.contactTelegramId === null) return "not_linked";
  return "pending";
}

const CLIENT_MESSAGE_NOTE: Record<Exclude<ClientMessageState, "none">, string> = {
  sent: "💬 Клиенту сообщено в Telegram",
  pending: "⚠️ Сообщение клиенту в Telegram не доставлено",
  not_linked: "💬 Клиент не подключён к боту, сообщение не отправлено",
};

/** Карточка заказа после нажатия: собирается из БД, кнопки — по статусу. */
export function buildOrderCard(order: OrderView, notifications: NotificationState[]) {
  const state = clientMessageState(order, notifications);
  const notes = orderStatusNotes(order);
  if (state !== "none") notes.push(CLIENT_MESSAGE_NOTE[state]);
  return {
    text: formatOrderCard(order, notes),
    keyboard: buildOrderKeyboard(order.id, order.status, state === "pending"),
  };
}

function groupChatId(): string {
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!chatId) throw new Error("TELEGRAM_CHAT_ID is not set");
  return chatId;
}

/** Карточка в группу; фото — ответом на неё. Сбой фото не отменяет карточку. */
export async function sendOrderCard(
  order: PlacedOrder,
  photo?: PhotoUpload,
): Promise<{ chatId: number; messageId: number }> {
  const chatId = groupChatId();
  const api = botApi("service");
  // Без карточки заказ в группе не виден, а переотправить её нечем: при сетевом сбое — один повтор.
  const message = await retryOnNetworkError(() =>
    api.sendMessage(chatId, formatOrderCard(order), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: buildOrderKeyboard(order.id),
    }),
  );

  if (photo) {
    try {
      await api.sendPhoto(chatId, new InputFile(photo.bytes, `photo.${PHOTO_EXTENSION[photo.type]}`), {
        reply_parameters: { message_id: message.message_id },
      });
    } catch (error) {
      console.error("[telegram] order photo failed:", telegramErrorText(error));
    }
  }
  return { chatId: message.chat.id, messageId: message.message_id };
}

/** Клиенту в чат клиентского бота: личный чат с пользователем — это его Telegram id. */
export async function sendOrderReceived(telegramUserId: number, number: number | null): Promise<void> {
  await botApi("client").sendMessage(telegramUserId, CLIENT_TEXT.orderReceived(number));
}

/** Статус заказа клиенту от клиентского бота. Ошибку (например, бот заблокирован) пробрасывает. */
export async function sendOrderStatus(telegramUserId: number, event: OrderEvent, number: number | null): Promise<void> {
  await botApi("client").sendMessage(telegramUserId, CLIENT_TEXT.orderStatus[event](number));
}

/** Битый тариф: клиент заказать не может, админу — сообщение в группу (ADR-0006 §2). */
export async function sendTariffAlert(clientName: string, optionName: string): Promise<void> {
  await botApi("service").sendMessage(
    groupChatId(),
    `⚠️ Не удалось рассчитать цену: клиент «${clientName}», опция «${optionName}». ` +
      "Клиент видит ошибку и не может оформить заказ. Проверьте tariff_params (docs/ops/clients.md).",
  );
}
