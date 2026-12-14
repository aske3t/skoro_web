import { formatPragueDateTime } from "../orders/prague-time.ts";
import { renderEmailHtml, renderEmailText, type EmailContent } from "./layout.ts";

/**
 * Письмо клиенту «заявка принята курьером». Языковых версий сайта пока нет (i18n — бэклог),
 * поэтому только чешский; новые языки добавляются в TEMPLATES, а язык будет браться
 * из версии сайта, с которой отправлена заявка.
 */
export type EmailLocale = "cs";

export type LeadTakenInput = {
  id: string;
  number: number | null;
  first_name: string | null;
  pickup_address: string | null;
  delivery_address: string | null;
  delivery_at: string | null; // null — как можно скорее
  recipient_name: string | null;
  recipient_phone: string | null;
  payment_method: string | null;
  message: string | null; // комментарий к доставке необязателен (P-36)
};

const MESSAGE_PREVIEW_MAX = 500;

const TEMPLATES = {
  cs: {
    subject: (number: string) => `Vaše objednávka č. ${number} byla přijata`,
    preheader: "Kurýr převzal vaši objednávku.",
    order: (number: string) => `Objednávka č. ${number}`,
    badge: "Přijato kurýrem",
    greeting: (name: string | null) => (name ? `Dobrý den, ${name},` : "Dobrý den,"),
    taken: (number: string) => `vaši objednávku č. ${number} převzal kurýr a pracuje na ní.`,
    summary: "Shrnutí doručení",
    pickup: "Vyzvednutí",
    delivery: "Doručení",
    deliveryTime: "Čas doručení",
    deliveryAsap: "co nejdříve",
    recipientName: "Příjemce",
    recipientPhone: "Telefon příjemce",
    payment: "Platba",
    note: "Poznámka",
    paymentLabel: { cash: "Hotově", online: "Platba na webu" } as Record<string, string>,
    support: "Dotazy a podpora",
    call: "",
    signature: "SKORO u vás",
  },
} satisfies Record<EmailLocale, unknown>;

/** Номер для клиента: порядковый `leads.number`; для старых строк без него — начало uuid. */
export function leadNumber(lead: { id: string; number: number | null }): string {
  return lead.number !== null ? String(lead.number) : lead.id.slice(0, 8).toUpperCase();
}

function truncate(value: string, max: number): string {
  const chars = Array.from(value.trim());
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("");
}

export function buildLeadTakenEmail(
  lead: LeadTakenInput,
  locale: EmailLocale = "cs",
): { subject: string; text: string; html: string } {
  const t = TEMPLATES[locale];
  const number = leadNumber(lead);
  const name = lead.first_name?.trim() || null;

  const rows: [string, string][] = [
    [t.pickup, lead.pickup_address ?? "—"],
    [t.delivery, lead.delivery_address ?? "—"],
    [t.deliveryTime, lead.delivery_at ? formatPragueDateTime(new Date(lead.delivery_at)) : t.deliveryAsap],
    ...(lead.recipient_name ? [[t.recipientName, lead.recipient_name] as [string, string]] : []),
    ...(lead.recipient_phone ? [[t.recipientPhone, lead.recipient_phone] as [string, string]] : []),
    [
      t.payment,
      lead.payment_method ? (t.paymentLabel[lead.payment_method] ?? lead.payment_method) : "—",
    ],
    ...(lead.message?.trim()
      ? [[t.note, truncate(lead.message, MESSAGE_PREVIEW_MAX)] as [string, string]]
      : []),
  ];

  const content: EmailContent = {
    locale,
    title: t.subject(number),
    preheader: t.preheader,
    badge: t.badge,
    heading: t.order(number),
    greeting: t.greeting(name),
    body: t.taken(number),
    summaryTitle: t.summary,
    rows,
    supportLabel: t.support,
    callLabel: t.call,
    signature: t.signature,
  };
  const text = renderEmailText(content);
  const html = renderEmailHtml(content);

  return { subject: t.subject(number), text, html };
}
