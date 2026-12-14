import { escapeHtml } from "../html.ts";
import { EMAIL_LOGO_CID, EMAIL_LOGO_HEIGHT, EMAIL_LOGO_WIDTH } from "./logo.ts";

// Общая вёрстка писем клиенту: тёмная карточка в цветах сайта, плашка, заголовок, текст,
// панель-сводка, кнопка звонка и логотип. Таблицы и inline-стили: так её понимают Gmail, Outlook и Seznam.

export const SUPPORT_PHONE = "+420 795 402 571";
const SUPPORT_PHONE_HREF = "tel:+420795402571";

const COLOR = {
  accent: "#b895ff",
  card: "#1f1526",
  panel: "#2a1e33",
  text: "#f4ede1",
  muted: "#b3a7bd",
  page: "#f3f0f6",
} as const;

export type EmailContent = {
  locale: string;
  /** `<title>` письма; обычно совпадает с темой. */
  title: string;
  preheader: string;
  badge: string;
  heading: string;
  greeting: string;
  body: string;
  summaryTitle: string;
  rows: [string, string][];
  supportLabel: string;
  callLabel: string;
  signature: string;
};

export function renderEmailText(content: EmailContent): string {
  return [
    content.greeting,
    "",
    content.body,
    "",
    `${content.summaryTitle}:`,
    ...content.rows.map(([label, value]) => `${label}: ${value}`),
    "",
    `${content.supportLabel}: ${SUPPORT_PHONE}`,
    "",
    content.signature,
  ].join("\n");
}

export function renderEmailHtml(content: EmailContent): string {
  const font = "font-family:Arial,Helvetica,sans-serif";
  const rowsHtml = content.rows
    .map(
      ([label, value]) => `
            <tr>
              <td style="${font};padding:6px 16px 6px 0;vertical-align:top;font-size:13px;color:${COLOR.accent};white-space:nowrap">${escapeHtml(label)}</td>
              <td style="${font};padding:6px 0;vertical-align:top;font-size:15px;line-height:1.45;color:${COLOR.text};white-space:pre-line">${escapeHtml(value)}</td>
            </tr>`,
    )
    .join("");

  return `<!doctype html>
<html lang="${content.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(content.title)}</title>
</head>
<body style="margin:0;padding:0;background:${COLOR.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(content.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLOR.page}">
  <tr>
    <td align="center" style="padding:32px 12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:${COLOR.card};border:1px solid ${COLOR.accent};border-radius:20px">
        <tr>
          <td style="padding:32px 32px 8px">
            <table role="presentation" cellpadding="0" cellspacing="0">
              <tr>
                <td style="${font};background:${COLOR.accent};color:${COLOR.card};font-size:11px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;padding:6px 12px;border-radius:999px">${escapeHtml(content.badge)}</td>
              </tr>
            </table>
            <h1 style="${font};margin:20px 0 0;font-size:28px;line-height:1.2;font-weight:bold;color:${COLOR.text}">${escapeHtml(content.heading)}</h1>
          </td>
        </tr>
        <tr>
          <td style="${font};padding:16px 32px 0;font-size:15px;line-height:1.6;color:${COLOR.text}">
            <p style="margin:0 0 8px">${escapeHtml(content.greeting)}</p>
            <p style="margin:0">${escapeHtml(content.body)}</p>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 32px 0">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLOR.panel};border-radius:14px">
              <tr>
                <td style="padding:20px 20px 14px">
                  <div style="${font};font-size:11px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:${COLOR.muted};margin-bottom:8px">${escapeHtml(content.summaryTitle)}</div>
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}
                  </table>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 32px 0">
            <div style="${font};font-size:13px;color:${COLOR.muted};margin-bottom:10px">${escapeHtml(content.supportLabel)}</div>
            <table role="presentation" cellpadding="0" cellspacing="0">
              <tr>
                <td style="background:${COLOR.accent};border-radius:999px">
                  <a href="${SUPPORT_PHONE_HREF}" style="${font};display:inline-block;padding:12px 24px;font-size:15px;font-weight:bold;color:${COLOR.card};text-decoration:none">${escapeHtml(content.callLabel)} ${SUPPORT_PHONE}</a>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:32px 32px 0">
            <div style="height:1px;line-height:1px;font-size:1px;background:${COLOR.panel}">&nbsp;</div>
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:24px 32px 32px">
            <img src="cid:${EMAIL_LOGO_CID}" width="${EMAIL_LOGO_WIDTH}" height="${EMAIL_LOGO_HEIGHT}" alt="${escapeHtml(content.signature)}" style="display:block;border:0;outline:none;${font};font-size:18px;font-weight:bold;color:${COLOR.text}">
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}
