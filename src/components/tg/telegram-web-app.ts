// Свои минимальные типы Telegram WebApp, без пакетов: только то, чем пользуется Mini App.
export type TelegramWebApp = {
  initData: string;
  colorScheme?: "light" | "dark";
  ready: () => void;
  expand: () => void;
  close: () => void;
  /** Вопрос «Закрыть?» при несохранённой форме; в старых клиентах Telegram метода нет. */
  enableClosingConfirmation?: () => void;
  disableClosingConfirmation?: () => void;
  /** Окно «OK / Отмена» Telegram; в старых клиентах метода нет. */
  showConfirm?: (message: string, callback: (confirmed: boolean) => void) => void;
};

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

// Адрес из документации Telegram: https://core.telegram.org/bots/webapps
export const TELEGRAM_WEB_APP_SRC = "https://telegram.org/js/telegram-web-app.js?64";

/** WebApp, если страница открыта из Telegram: вне Telegram скрипт грузится, но `initData` пуст. */
export function currentWebApp(): TelegramWebApp | null {
  const webApp = window.Telegram?.WebApp;
  return webApp?.initData ? webApp : null;
}

/**
 * Подтверждение действия окном Telegram, без него — окном браузера. Telegram бросает ошибку, если
 * окно уже открыто (двойное нажатие): тогда это «нет».
 */
export function askConfirm(message: string): Promise<boolean> {
  const webApp = currentWebApp();
  const show = webApp?.showConfirm;
  if (!show) return Promise.resolve(window.confirm(message));
  return new Promise((resolve) => {
    try {
      show.call(webApp, message, resolve);
    } catch {
      resolve(false);
    }
  });
}
