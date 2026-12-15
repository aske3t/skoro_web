import { Agent } from "node:https";
import type { ApiClientOptions } from "grammy";

/**
 * Настройки HTTP-клиента grammY для обоих ботов.
 *
 * В Node grammY держит соединения с Telegram открытыми (keepAlive). На Vercel функция засыпает
 * между вызовами, Telegram за это время закрывает простаивающее соединение, и следующий запрос
 * в него падает с «Network request for '…' failed!» — так не ушла карточка заказа №6 (2026-12-13).
 * Новое соединение на каждый запрос дороже на 0,1–0,2 с, зато без этого класса сбоев.
 */
export const TELEGRAM_CLIENT_OPTIONS: ApiClientOptions = {
  baseFetchConfig: { agent: new Agent({ keepAlive: false }), compress: true },
};
