/** Адрес Mini App админки с параметром `startapp`; `null` — имя бота или приложения не задано. */
function adminAppLink(startParam: string): string | null {
  const bot = process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "");
  const app = process.env.TELEGRAM_ADMIN_APP_NAME?.trim();
  return bot && app ? `https://t.me/${bot}/${app}?startapp=${startParam}` : null;
}

/**
 * Прямая ссылка на админку клиентов из заявки (ADR-0007 §1): кнопку `web_app` Telegram в группе
 * не принимает. `null` — имя бота или приложения из @BotFather `/newapp` не задано.
 */
export function leadAdminLink(leadId: string): string | null {
  return adminAppLink(`lead_${leadId}`);
}

/** Заказ в админке (ADR-0008 §6): назначить договорную цену или подтвердить её за клиента. */
export function orderAdminLink(orderId: string): string | null {
  return adminAppLink(`order_${orderId}`);
}
