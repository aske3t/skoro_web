import { after } from "next/server";

/**
 * Работа после ответа на вебхук: grammY ждёт обработчик 10 секунд, а карточка с фото и видео по
 * ссылке может идти дольше — тогда Telegram получил бы ошибку и прислал нажатие снова. Вне запроса
 * Next (локальный polling, `scripts/telegram-bot-dev.mts`) `after` недоступен — работа выполняется сразу.
 */
export async function afterResponse(work: () => Promise<void>): Promise<void> {
  try {
    after(work);
  } catch {
    await work();
  }
}
