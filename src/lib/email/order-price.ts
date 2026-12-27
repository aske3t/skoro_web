import type { EmailLocale } from "./lead-taken.ts";
import { renderEmailHtml, renderEmailText, type EmailContent } from "./layout.ts";
import { orderEmailFrame, orderEmailRows, type OrderStatusEmailInput } from "./order-status.ts";

/**
 * Письма клиенту о договорной цене (ADR-0008 §6): менеджер назначил цену; цена согласована.
 * Подтвердить или отказаться можно только в Telegram — в письме кнопок нет. Только чешский, как
 * остальные письма (P-29). Тексты — черновики для владельца.
 */
export type PriceEmailEvent = "offer" | "agreed";

type PriceTexts = {
  subject: (number: string) => string;
  preheader: string;
  badge: string;
  body: (number: string, price: string) => string;
};

const TEMPLATES = {
  cs: {
    events: {
      offer: {
        subject: (number) => `Cena objednávky č. ${number}`,
        preheader: "Navrhli jsme cenu vaší objednávky.",
        badge: "Cena",
        body: (number, price) =>
          `cenu vaší objednávky č. ${number} jsme stanovili na ${price} Kč. Potvrďte ji prosím v Telegramu ` +
          "v chatu se SKORO — teprve potom objednávku předáme kurýrům. Pokud vám cena nevyhovuje, můžete ji tamtéž odmítnout.",
      },
      agreed: {
        subject: (number) => `Cena objednávky č. ${number} je potvrzena`,
        preheader: "Cena vaší objednávky je potvrzena.",
        badge: "Potvrzeno",
        body: (number, price) => `cena vaší objednávky č. ${number} je potvrzena: ${price} Kč. Objednávku jsme předali kurýrům.`,
      },
    } satisfies Record<PriceEmailEvent, PriceTexts>,
    note: "Poznámka",
  },
} satisfies Record<EmailLocale, unknown>;

/** Cena в письме: «450», «220,50». */
const czk = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2).replace(".", ","));

export function buildOrderPriceEmail(
  order: OrderStatusEmailInput,
  offer: { price: number; note: string | null },
  event: PriceEmailEvent,
  locale: EmailLocale = "cs",
): { subject: string; text: string; html: string } {
  const t = TEMPLATES[locale];
  const e = t.events[event];
  const frame = orderEmailFrame(order, locale);
  // Цена в сводке — та, о которой письмо, даже если в заказе её ещё нет.
  const rows = orderEmailRows({ ...order, total: offer.price, buyoutFee: null }, locale);
  if (offer.note) rows.push([t.note, offer.note]);

  const content: EmailContent = {
    locale,
    title: e.subject(frame.number),
    preheader: e.preheader,
    badge: e.badge,
    heading: frame.heading,
    greeting: frame.greeting,
    body: e.body(frame.number, czk(offer.price)),
    summaryTitle: frame.summaryTitle,
    rows,
    supportLabel: frame.supportLabel,
    callLabel: frame.callLabel,
    signature: frame.signature,
  };
  return { subject: e.subject(frame.number), text: renderEmailText(content), html: renderEmailHtml(content) };
}
