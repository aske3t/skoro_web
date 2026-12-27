import { InlineKeyboard, Keyboard } from "grammy";
import { clientCancelRule } from "../../orders/client-cancel.ts";
import { formatPragueDateTime } from "../../orders/prague-time.ts";
import type { PriceState } from "../../orders/price-state.ts";
import type { RecentOrder } from "../../orders/queries.ts";
import type { ClientContact } from "../contacts.ts";

// Черновики текстов для утверждения владельцем.
const SUPPORT_PHONE = "+420 795 402 571";

const PAYMENT_LABEL: Record<string, string> = {
  invoice: "по счёту",
  cash: "наличными",
};

// Метки статусов — ADR-0005 §4. Значения order_status не меняются.
const STATUS_LABEL: Record<string, string> = {
  new: "Ожидает подтверждения",
  in_progress: "Принят",
  delivered: "Доставлен",
  cancelled: "Отменён",
};

// Договорной заказ до согласования цены (ADR-0008 §6): статус `new`, но ждёт не курьера.
const PRICE_STATUS_LABEL: Partial<Record<PriceState, string>> = {
  awaiting_price: "Ждёт цену от менеджера",
  awaiting_confirmation: "Ждёт вашего подтверждения цены",
};

const orderNumber = (number: number | null) => (number !== null ? ` №${number}` : "");

/** Цена в кронах: «450», «220,50». */
export function formatCzk(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(".", ",");
}

export const MENU = {
  howToConnect: "Как подключиться",
  contactGuest: "Связаться",
  newOrder: "🆕 Новый заказ",
  myOrders: "📋 Мои заказы",
  profile: "👤 Профиль",
  contactClient: "☎️ Связаться",
} as const;

export const TEXT = {
  guestWelcome: "Это бот Skoro для клиентов. Чтобы заказывать доставку, подключитесь по ссылке-приглашению от менеджера.",
  howToConnect: "Попросите у вашего менеджера Skoro ссылку-приглашение и откройте её в Telegram. Ссылка срабатывает один раз и действует 7 дней.",
  contact: `Связаться со Skoro: ${SUPPORT_PHONE}`,
  // Формулировка из ADR-0006 §5, одна на все причины: причину отказа посторонним не раскрываем.
  inviteInvalid: "Ссылка недействительна — попросите менеджера прислать новую",
  greeting: (clientName: string) => `Здравствуйте, ${clientName}`,
  comingSoon: "Появится на следующем шаге.",
  noOrders: "Заказов пока нет. Нажмите «🆕 Новый заказ».",
  cancelAsk: (number: number | null) => `Отменить заказ${number !== null ? ` №${number}` : ""}?`,
  cancelDone: (number: number | null) => `Заказ${number !== null ? ` №${number}` : ""} отменён.`,
  cancelKept: "Хорошо, заказ остаётся в силе.",
  cancelManager: `Этот заказ можно отменить только через менеджера: ${SUPPORT_PHONE}`,
  cancelClosed: "Заказ уже завершён или отменён.",
  cancelNotFound: "Заказ не найден.",
  cancelYes: "Да, отменить",
  cancelNo: "Нет",
  cancelButton: (number: number | null) => `❌ Отменить №${number ?? "—"}`,
  orderReceived: (number: number | null) => `Заказ${orderNumber(number)} получен, ждёт подтверждения`,
  // Договорная цена (P-62): цены в заказе ещё нет.
  orderAwaitingPrice: (number: number | null) =>
    `Заказ${orderNumber(number)} получен. Менеджер назначит цену и пришлёт её сюда на подтверждение.`,
  // Договорная цена (ADR-0008 §6): цена с кнопками, ответы на нажатия.
  priceOffer: (number: number | null, price: number, note: string | null) =>
    [
      `Цена заказа${orderNumber(number)}: ${formatCzk(price)} Kč`,
      ...(note ? ["", `Комментарий менеджера: ${note}`] : []),
      "",
      "Подтвердите цену — и мы передадим заказ курьерам. Если цена не подходит, откажитесь: заказ будет отменён.",
    ].join("\n"),
  priceConfirm: "✅ Подтвердить",
  priceDecline: "❌ Отказаться",
  priceDeclineYes: "Да, отменить заказ",
  priceDeclineBack: "Назад",
  priceDeclineAsk: "Отказаться от цены? Заказ будет отменён.",
  priceAgreed: (number: number | null, price: number) =>
    `✅ Цена ${formatCzk(price)} Kč подтверждена. Заказ${orderNumber(number)} передан курьерам.`,
  priceAgreedByManager: (number: number | null, price: number) =>
    `Цена заказа${orderNumber(number)} согласована: ${formatCzk(price)} Kč. Заказ передан курьерам.`,
  priceDeclined: (number: number | null) => `Вы отказались от цены. Заказ${orderNumber(number)} отменён.`,
  priceStale: "Менеджер изменил цену — подтвердите её в новом сообщении.",
  priceAlreadyAgreed: (number: number | null) => `Цена заказа${orderNumber(number)} уже подтверждена.`,
  priceClosed: "Заказ уже отменён или завершён.",
  // Статусы заказа клиенту (ADR-0006 §7). Отклонение и отмена — одно сообщение.
  orderStatus: {
    accepted: (number: number | null) => `Заказ${orderNumber(number)} принят в работу.`,
    delivered: (number: number | null) => `Заказ${orderNumber(number)} доставлен. Спасибо, что выбрали Skoro!`,
    cancelled: (number: number | null) =>
      `Заказ${orderNumber(number)} отменён. Если это ошибка, позвоните нам: ${SUPPORT_PHONE}`,
  },
  newOrder: "Выберите услугу — форма заказа откроется прямо в Telegram.",
  noOptions: `Для вас пока не подключено ни одной услуги. Свяжитесь с менеджером: ${SUPPORT_PHONE}`,
  notConnected: "Сначала подключитесь по ссылке-приглашению от менеджера.",
  logoutDone: "Этот Telegram отключён. Чтобы подключиться снова, попросите у менеджера новую ссылку.",
  logoutGuest: "Этот Telegram не подключён.",
  unavailable: `Сервис временно недоступен. Попробуйте позже или позвоните: ${SUPPORT_PHONE}`,
  chooseFromMenu: "Выберите действие в меню.",
} as const;

export function formatProfile(contact: ClientContact): string {
  return [
    `Клиент: ${contact.clientName}`,
    `Контакт: ${contact.name}`,
    `Телефон: ${contact.phone ?? "—"}`,
    `Email: ${contact.email ?? "—"}`,
    `Оплата: ${PAYMENT_LABEL[contact.paymentMethod] ?? contact.paymentMethod}`,
    "",
    "Отключить этот Telegram: /logout",
  ].join("\n");
}

const cancelRuleOf = (order: RecentOrder, now: Date) =>
  clientCancelRule(
    { status: order.status, scheduledFor: order.scheduledFor, slotSlug: order.slotSlug, priceState: order.priceState },
    now,
  );

function statusLine(order: RecentOrder): string {
  const negotiating = order.status === "new" ? PRICE_STATUS_LABEL[order.priceState] : undefined;
  return negotiating ?? STATUS_LABEL[order.status] ?? order.status;
}

function priceLine(order: RecentOrder): string {
  if (order.price !== null) return `${formatCzk(order.price)} Kč`;
  if (order.status !== "new") return "—";
  if (order.priceState === "awaiting_price") return "назначит менеджер";
  if (order.priceState === "awaiting_confirmation" && order.priceOffered !== null) {
    return `${formatCzk(order.priceOffered)} Kč — подтвердите в сообщении с ценой`;
  }
  return "—";
}

export function formatRecentOrders(orders: RecentOrder[], now = new Date()): string {
  if (orders.length === 0) return TEXT.noOrders;
  const blocks = orders.map((order) => {
    const lines = [
      `№${order.number ?? "—"} · ${order.optionName ?? "Заказ"}`,
      `Когда: ${order.scheduledFor ? formatPragueDateTime(new Date(order.scheduledFor)) : "как можно скорее"}`,
      `Статус: ${statusLine(order)}`,
      `Цена: ${priceLine(order)}`,
    ];
    const rule = cancelRuleOf(order, now);
    if (rule === "express" || rule === "too_late") lines.push("Отменить — только через менеджера");
    return lines.join("\n");
  });
  return [`Последние заказы (${orders.length}):`, ...blocks].join("\n\n");
}

/** Кнопки отмены — только у заказов, которые клиент может отменить сейчас (ADR-0005 §4). */
export function recentOrdersKeyboard(orders: RecentOrder[], now = new Date()): InlineKeyboard | undefined {
  const cancellable = orders.filter((order) => cancelRuleOf(order, now) === "ok");
  if (cancellable.length === 0) return undefined;
  const keyboard = new InlineKeyboard();
  for (const order of cancellable) keyboard.text(TEXT.cancelButton(order.number), `cc:ask:${order.id}`).row();
  return keyboard;
}

export function cancelConfirmKeyboard(orderId: string): InlineKeyboard {
  return new InlineKeyboard().text(TEXT.cancelYes, `cc:yes:${orderId}`).text(TEXT.cancelNo, `cc:no:${orderId}`);
}

/**
 * Кнопки цены: `pc:<шаг>:<заказ>:<метка цены>` (≤ 64 байт). Метка — миллисекунды `price_set_at`:
 * кнопка старой цены не подтвердит новую. Шаги: `y` — подтвердить, `n` — спросить об отказе,
 * `d` — отказаться, `b` — вернуть кнопки.
 */
export function priceOfferKeyboard(orderId: string, stamp: number): InlineKeyboard {
  return new InlineKeyboard().text(TEXT.priceConfirm, `pc:y:${orderId}:${stamp}`).text(TEXT.priceDecline, `pc:n:${orderId}:${stamp}`);
}

export function priceDeclineKeyboard(orderId: string, stamp: number): InlineKeyboard {
  return new InlineKeyboard()
    .text(TEXT.priceDeclineYes, `pc:d:${orderId}:${stamp}`)
    .row()
    .text(TEXT.priceDeclineBack, `pc:b:${orderId}:${stamp}`);
}

export function guestKeyboard(): Keyboard {
  return new Keyboard().text(MENU.howToConnect).text(MENU.contactGuest).resized().persistent();
}

export function clientKeyboard(): Keyboard {
  return new Keyboard()
    .text(MENU.newOrder)
    .text(MENU.myOrders)
    .row()
    .text(MENU.profile)
    .text(MENU.contactClient)
    .resized()
    .persistent();
}
