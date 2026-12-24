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

export const paymentLabel = (method: string) => PAYMENT_LABEL[method] ?? method;

const PHOTO_EXTENSION: Record<PhotoUpload["type"], string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

// Лимит текста Telegram — 4096 символов; длинное поле (комментарий до 4000) режем.
const VALUE_MAX = 1000;

export const ORDER_BUTTON_TEXT = {
  accept: "✅ Принять",
  refuse: "🙅 Отказаться",
  deliver: "📦 Доставлен",
  cancel: "❌ Отменить",
  notify: "🔁 Повторить уведомление клиенту",
} as const satisfies Record<OrderCallbackAction, string>;

// Кнопки по статусу (ADR-0006 §7): у нового — принять или отказаться (курьеры и админы) и отменить заказ
// (админ); у принятого — доставлен (принявший или админ) и отменить (админ). Видны всем, права — при нажатии.
const STATUS_ROWS: Record<OrderStatus, { action: OrderCallbackAction; text?: string }[][]> = {
  new: [[{ action: "accept" }, { action: "refuse" }], [{ action: "cancel", text: "❌ Отменить заказ" }]],
  in_progress: [[{ action: "deliver" }, { action: "cancel" }]],
  delivered: [],
  cancelled: [],
};

export function clip(value: string): string {
  const chars = Array.from(value);
  return chars.length > VALUE_MAX ? `${chars.slice(0, VALUE_MAX).join("")}…` : value;
}

/** Разделитель блоков карточки: шапка, что везём, выкуп, цена. */
export const CARD_SEPARATOR = "──────────";

/**
 * Цена с комиссией за выкуп раскладывается: курьеру и админу видно, за что сумма (ADR-0008 §4).
 * Договорная до согласования (P-62) — без суммы.
 */
export function priceText({ total, buyoutFee }: Pick<PlacedOrder, "total" | "buyoutFee">): string {
  if (total === null) return "договорная, не согласована";
  return buyoutFee === null ? `${total} Kč` : `${total} Kč (доставка ${total - buyoutFee} + комиссия за выкуп ${buyoutFee})`;
}

/** Выкуп — отдельным жирным блоком: эти деньги курьер платит в точке, их нельзя пропустить. */
function buyoutBlock(buyout: NonNullable<PlacedOrder["buyout"]>): string[] {
  return [
    `<b>💰 Выкуп: заплатить ${buyout.amount} Kč</b>`,
    ...(buyout.orderRef ? [`<b>Заказ или бронь: №${escapeHtml(clip(buyout.orderRef))}</b>`] : []),
    "Чек — фото ответом на это сообщение.",
  ];
}

/** `notes` — готовый HTML (вызывающий экранирует сам), дописывается под карточкой. */
export function formatOrderCard(order: PlacedOrder, notes: string[] = []): string {
  const phone = order.contactPhone
    ? `, <a href="tel:${escapeHtml(order.contactPhone)}">${escapeHtml(order.contactPhone)}</a>`
    : "";
  const blocks = [
    [
      `<b>Новый заказ${order.number !== null ? ` №${order.number}` : ""} · ${escapeHtml(order.optionName)}</b>`,
      `Клиент: ${escapeHtml(order.clientName)}`,
      `Контакт: ${escapeHtml(order.contactName)}${phone}`,
    ],
    // Строка выкупа из сводки не повторяется: у выкупа свой блок.
    order.summary
      .filter((line) => !(order.buyout && line.field === "buyout"))
      .map((line) => `${escapeHtml(line.label)}: ${escapeHtml(clip(line.value))}`),
    ...(order.buyout ? [buyoutBlock(order.buyout)] : []),
    [
      `Слот: ${escapeHtml(order.slotLabel)} · Цена: ${priceText(order)}`,
      `Оплата: ${escapeHtml(PAYMENT_LABEL[order.paymentMethod] ?? order.paymentMethod)}`,
      `ID: ${order.id}`,
    ],
  ];
  const card = blocks
    .filter((lines) => lines.length > 0)
    .map((lines) => lines.join("\n"))
    .join(`\n${CARD_SEPARATOR}\n`);
  return notes.length > 0 ? `${card}\n\n${notes.join("\n")}` : card;
}

export function buildOrderKeyboard(orderId: string, status: OrderStatus = "new", retry = false) {
  const rows = STATUS_ROWS[status].map((row) =>
    row.map(({ action, text }) => ({ text: text ?? ORDER_BUTTON_TEXT[action], callback_data: buildOrderCallback(action, orderId) })),
  );
  if (retry) {
    rows.push([{ text: ORDER_BUTTON_TEXT.notify, callback_data: buildOrderCallback("notify", orderId) }]);
  }
  return { inline_keyboard: rows };
}

/**
 * Строки «кто и когда»: принял — по `accepted_by_*`, доставил и отменил — по `handled_by_*` (последний нажавший).
 * Ниже — отказы курьеров с причинами.
 */
export function orderStatusNotes(order: OrderView): string[] {
  const by = (status: OrderStatus) =>
    order.status === status && order.handledByName ? `: <b>${escapeHtml(order.handledByName)}</b>` : "";
  const at = (iso: string) => formatPragueDateTime(new Date(iso));

  const notes: string[] = [];
  for (const decline of order.declines) {
    const why = decline.reason ? ` — ${escapeHtml(clip(decline.reason))}` : " — причина не указана";
    notes.push(`🙅 Отказался: ${escapeHtml(decline.courierName)}${why}`);
  }
  if (order.escalatedAt) notes.push(`⏰ Передан менеджеру · ${at(order.escalatedAt)}`);
  if (order.acceptedAt) {
    const acceptedBy = order.acceptedByName ? `: <b>${escapeHtml(order.acceptedByName)}</b>` : by("in_progress");
    notes.push(`✅ Принял${acceptedBy} · ${at(order.acceptedAt)}`);
  }
  if (order.deliveredAt) notes.push(`📦 Доставлен${by("delivered")} · ${at(order.deliveredAt)}`);
  if (order.cancelledAt) {
    if (order.cancelledBy === "client") {
      notes.push(`❌ Отменён клиентом · ${at(order.cancelledAt)}`);
    } else {
      const when = order.acceptedAt ? "" : " до принятия";
      notes.push(`❌ Отменён${when}${by("cancelled")} · ${at(order.cancelledAt)}`);
    }
  }
  return notes;
}

export type ChannelState = "sent" | "pending" | "skipped";
export type ClientDeliveryState = { telegram: ChannelState; email: ChannelState } | null;

/**
 * Дошло ли до клиента уведомление о текущем статусе — по каждому каналу. `pending` — не ушло,
 * нужна кнопка повтора; `skipped` — канала у контакта нет. `null` — у нового заказа сообщать нечего.
 * Уведомление о прошлом статусе не считается: важно, знает ли клиент о текущем.
 */
export function clientDeliveryState(order: OrderView, notifications: NotificationState[]): ClientDeliveryState {
  const event = eventOfStatus(order.status);
  if (!event) return null;
  const state = (channel: "telegram" | "email", available: boolean): ChannelState => {
    const row = notifications.find((n) => n.event === event && n.channel === channel);
    if (row?.sentAt) return "sent";
    return available ? "pending" : "skipped";
  };
  return {
    telegram: state("telegram", order.contactTelegramId !== null),
    email: state("email", Boolean(order.contactEmail?.trim())),
  };
}

const CHANNEL_NOTE: Record<"telegram" | "email", Record<ChannelState, string>> = {
  telegram: {
    sent: "💬 Клиенту сообщено в Telegram",
    pending: "⚠️ Сообщение клиенту в Telegram не доставлено",
    skipped: "💬 Клиент не подключён к боту, сообщение не отправлено",
  },
  email: {
    sent: "📧 Клиенту отправлено письмо",
    pending: "⚠️ Письмо клиенту не отправлено",
    skipped: "📧 У контакта нет email, письмо не отправлено",
  },
};

/** Карточка заказа после нажатия: собирается из БД, кнопки — по статусу. */
export function buildOrderCard(order: OrderView, notifications: NotificationState[]) {
  const state = clientDeliveryState(order, notifications);
  const notes = orderStatusNotes(order);
  if (state) notes.push(CHANNEL_NOTE.telegram[state.telegram], CHANNEL_NOTE.email[state.email]);
  const retry = state !== null && (state.telegram === "pending" || state.email === "pending");
  return {
    text: formatOrderCard(order, notes),
    keyboard: buildOrderKeyboard(order.id, order.status, retry),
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

/**
 * Клиенту в чат клиентского бота: личный чат с пользователем — это его Telegram id.
 * У договорного заказа (P-62) цены ещё нет — клиент ждёт её от менеджера.
 */
export async function sendOrderReceived(
  telegramUserId: number,
  number: number | null,
  { negotiated = false }: { negotiated?: boolean } = {},
): Promise<void> {
  const text = negotiated ? CLIENT_TEXT.orderAwaitingPrice(number) : CLIENT_TEXT.orderReceived(number);
  await botApi("client").sendMessage(telegramUserId, text);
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
