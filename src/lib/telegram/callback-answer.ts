import type { Context } from "grammy";
import { telegramErrorText } from "./telegram-errors.ts";

/**
 * Ответ на нажатие кнопки. Ошибку не пробрасываем: Telegram отклоняет ответ на устаревшее нажатие
 * (бот был выключен), а дальнейшая обработка важнее «часиков» на кнопке.
 */
export async function answerCallback(ctx: Context, text: string, alert = false): Promise<void> {
  try {
    await ctx.answerCallbackQuery({ text, show_alert: alert });
  } catch (error) {
    console.warn("[telegram] answerCallbackQuery failed:", telegramErrorText(error));
  }
}
