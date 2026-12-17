/**
 * Прямая ссылка на админку клиентов из заявки (ADR-0007 §1): кнопку `web_app` Telegram в группе
 * не принимает. `null` — имя бота или приложения из @BotFather `/newapp` не задано.
 */
export function leadAdminLink(leadId: string): string | null {
  const bot = process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "");
  const app = process.env.TELEGRAM_ADMIN_APP_NAME?.trim();
  return bot && app ? `https://t.me/${bot}/${app}?startapp=lead_${leadId}` : null;
}
