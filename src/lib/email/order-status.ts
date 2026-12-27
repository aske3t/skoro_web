import type { BuyoutValue } from "../options/forms/index.ts";
import { formatPragueDateTime } from "../orders/prague-time.ts";
import type { OrderEvent } from "../orders/status.ts";
import type { EmailLocale } from "./lead-taken.ts";
import { renderEmailHtml, renderEmailText, type EmailContent } from "./layout.ts";

/**
 * Письмо клиенту о статусе заказа: принят, доставлен, отменён (ADR-0006 §7). Только чешский, как
 * письмо о заявке (P-29). Тексты — черновики для владельца.
 */
export type OrderStatusEmailInput = {
  id: string;
  number: number | null;
  contactName: string | null;
  fromAddress: string | null;
  toAddress: string | null;
  /** `null` — как можно скорее. */
  scheduledFor: string | null;
  /** Цена услуги, комиссия за выкуп включена (ADR-0008 §4); `null` — договорная, ещё не согласована. */
  total: number | null;
  buyoutFee: number | null;
  /** Сумма выкупа — возмещение, не цена: отдельной строкой. */
  buyout: BuyoutValue | null;
  paymentMethod: string;
};

type EventTexts = {
  subject: (number: string) => string;
  preheader: string;
  badge: string;
  body: (number: string) => string;
};

const TEMPLATES = {
  cs: {
    events: {
      accepted: {
        subject: (number) => `Objednávka č. ${number} byla přijata`,
        preheader: "Vaši objednávku jsme přijali.",
        badge: "Přijato",
        body: (number) => `vaši objednávku č. ${number} jsme přijali. Kurýr se jí už věnuje.`,
      },
      delivered: {
        subject: (number) => `Objednávka č. ${number} byla doručena`,
        preheader: "Vaše objednávka je doručena.",
        badge: "Doručeno",
        body: (number) => `vaše objednávka č. ${number} byla doručena. Děkujeme, že využíváte SKORO u vás.`,
      },
      cancelled: {
        subject: (number) => `Objednávka č. ${number} byla zrušena`,
        preheader: "Vaše objednávka byla zrušena.",
        badge: "Zrušeno",
        body: (number) => `vaše objednávka č. ${number} byla zrušena. Pokud jde o omyl, zavolejte nám.`,
      },
    } satisfies Record<OrderEvent, EventTexts>,
    order: (number: string) => `Objednávka č. ${number}`,
    greeting: (name: string | null) => (name ? `Dobrý den, ${name},` : "Dobrý den,"),
    summary: "Shrnutí objednávky",
    pickup: "Vyzvednutí",
    delivery: "Doručení",
    deliveryTime: "Čas doručení",
    deliveryAsap: "co nejdříve",
    price: "Cena",
    priceWithFee: (total: number, fee: number) => `${total} Kč (z toho poplatek za výkup ${fee} Kč)`,
    buyout: "Výkup k proplacení",
    buyoutValue: (amount: number, orderRef: string | null) =>
      orderRef ? `${amount} Kč, objednávka č. ${orderRef}` : `${amount} Kč`,
    payment: "Platba",
    paymentLabel: { invoice: "Fakturou", cash: "Hotově" } as Record<string, string>,
    support: "Dotazy a podpora",
    call: "",
    signature: "SKORO u vás",
  },
} satisfies Record<EmailLocale, unknown>;

/** Номер для клиента: порядковый `orders.number`; для строк без него — начало uuid. */
function orderNumber(order: { id: string; number: number | null }): string {
  return order.number !== null ? String(order.number) : order.id.slice(0, 8).toUpperCase();
}


/** Цена письма: договорная до согласования (P-62) — прочерк. */
function priceValue(t: { priceWithFee: (total: number, fee: number) => string }, total: number | null, fee: number | null): string {
  if (total === null) return "—";
  return fee === null ? `${total} Kč` : t.priceWithFee(total, fee);
}
/** Строки сводки заказа в письме: адреса, время, цена, выкуп, оплата. Общие для писем о статусе и о цене. */
export function orderEmailRows(order: OrderStatusEmailInput, locale: EmailLocale = "cs"): [string, string][] {
  const t = TEMPLATES[locale];
  return [
    [t.pickup, order.fromAddress ?? "—"],
    [t.delivery, order.toAddress ?? "—"],
    [t.deliveryTime, order.scheduledFor ? formatPragueDateTime(new Date(order.scheduledFor)) : t.deliveryAsap],
    [t.price, priceValue(t, order.total, order.buyoutFee)],
    ...(order.buyout ? [[t.buyout, t.buyoutValue(order.buyout.amount, order.buyout.orderRef)] as [string, string]] : []),
    [t.payment, t.paymentLabel[order.paymentMethod] ?? order.paymentMethod],
  ];
}

/** Общие подписи письма о заказе: заголовок, приветствие, подпись. */
export function orderEmailFrame(order: OrderStatusEmailInput, locale: EmailLocale = "cs") {
  const t = TEMPLATES[locale];
  return {
    number: orderNumber(order),
    heading: t.order(orderNumber(order)),
    greeting: t.greeting(order.contactName?.trim() || null),
    summaryTitle: t.summary,
    supportLabel: t.support,
    callLabel: t.call,
    signature: t.signature,
  };
}

export function buildOrderStatusEmail(
  order: OrderStatusEmailInput,
  event: OrderEvent,
  locale: EmailLocale = "cs",
): { subject: string; text: string; html: string } {
  const t = TEMPLATES[locale];
  const e = t.events[event];
  const number = orderNumber(order);
  const rows = orderEmailRows(order, locale);

  const content: EmailContent = {
    locale,
    title: e.subject(number),
    preheader: e.preheader,
    badge: e.badge,
    heading: t.order(number),
    greeting: t.greeting(order.contactName?.trim() || null),
    body: e.body(number),
    summaryTitle: t.summary,
    rows,
    supportLabel: t.support,
    callLabel: t.call,
    signature: t.signature,
  };
  return { subject: e.subject(number), text: renderEmailText(content), html: renderEmailHtml(content) };
}
