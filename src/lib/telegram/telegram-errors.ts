import { HttpError } from "grammy";

// Токен в адресе Bot API: https://api.telegram.org/bot<id>:<secret>/method.
const TOKEN_RE = /bot\d+:[A-Za-z0-9_-]+/g;
const REASON_MARK = "reason: ";

/**
 * Текст ошибки для лога. У сетевой ошибки grammY добавляет исходную причину (код и текст системной
 * ошибки): без неё «Network request failed» не объясняет, что случилось. Текст причины от node-fetch
 * содержит полный адрес запроса с токеном бота, поэтому берётся только часть после «reason:»,
 * а токен вырезается из всего текста.
 */
export function telegramErrorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error).replace(TOKEN_RE, "bot***");

  let text = error.message;
  const cause = (error as { error?: unknown }).error;
  if (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code;
    const at = cause.message.lastIndexOf(REASON_MARK);
    const reason = at >= 0 ? cause.message.slice(at + REASON_MARK.length) : cause.message;
    text += ` Cause: ${cause.name}${typeof code === "string" ? ` ${code}` : ""}: ${reason}`;
  }
  return text.replace(TOKEN_RE, "bot***");
}

/**
 * Один повтор при сетевой ошибке (запрос не дошёл или ответ потерян). Ошибки самого Telegram
 * (`GrammyError`: 400, 403 и т. п.) не повторяются — повтор их не исправит. Если Telegram запрос
 * всё же принял, а потерялся только ответ, повтор даст дубль; для карточки заказа дубль лучше потери.
 */
export async function retryOnNetworkError<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    console.warn("[telegram] network error, retrying once:", telegramErrorText(error));
    return send();
  }
}
