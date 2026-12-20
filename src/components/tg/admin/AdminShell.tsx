"use client";

import Script from "next/script";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { ClientAdminErrorCode } from "@/lib/clients/constants";
import { currentWebApp, TELEGRAM_WEB_APP_SRC } from "../telegram-web-app";
import { ErrorNote, Hint } from "./ui";

const InitDataContext = createContext("");

type Stage = { kind: "loading" } | { kind: "outside" } | { kind: "script_failed" } | { kind: "ready"; initData: string };

/**
 * Каркас админки (ADR-0007 §2): ждёт Telegram и отдаёт страницам `initData`. Сам каркас доступ не
 * проверяет и данных не содержит — их отдаёт сервер после проверки в каждом Server Action.
 */
export function AdminShell({ children }: { children: ReactNode }) {
  const [stage, setStage] = useState<Stage>({ kind: "loading" });
  const startedRef = useRef(false);

  function start() {
    if (startedRef.current) return;
    startedRef.current = true;

    const webApp = currentWebApp();
    if (!webApp) {
      setStage({ kind: "outside" });
      return;
    }
    if (webApp.colorScheme) document.documentElement.style.colorScheme = webApp.colorScheme;
    webApp.ready();
    webApp.expand();
    setStage({ kind: "ready", initData: webApp.initData });
  }

  return (
    <main className="mx-auto max-w-md px-4 pb-10 pt-5">
      <Script
        src={TELEGRAM_WEB_APP_SRC}
        strategy="afterInteractive"
        onReady={start}
        onError={() => setStage({ kind: "script_failed" })}
      />
      {stage.kind === "loading" && <Hint>Загружаем…</Hint>}
      {stage.kind === "outside" && <p>Откройте клиентов через служебного бота Skoro: команда /client.</p>}
      {stage.kind === "script_failed" && (
        <p>Не удалось связаться с Telegram. Проверьте интернет и откройте страницу заново.</p>
      )}
      {stage.kind === "ready" && (
        <InitDataContext.Provider value={stage.initData}>{children}</InitDataContext.Provider>
      )}
    </main>
  );
}

export const useInitData = () => useContext(InitDataContext);

type Result = { status: "ok" } | { status: "error"; code: ClientAdminErrorCode };

/**
 * Загрузка данных страницы её Server Action. Пока ответа нет — `null`. `load` — сам action,
 * а не стрелка вокруг него: у стрелки новая ссылка на каждый рендер, и запрос ушёл бы заново.
 */
export function useAdminData<T extends Result>(load: (initData: string, id: string) => Promise<T>, id = ""): T | null {
  const initData = useInitData();
  const [loaded, setLoaded] = useState<{ id: string; result: T } | null>(null);

  useEffect(() => {
    let stale = false;
    const finish = (result: T) => {
      if (!stale) setLoaded({ id, result });
    };
    load(initData, id)
      .then(finish)
      .catch(() => finish({ status: "error", code: "server_error" } as T));
    return () => {
      stale = true;
    };
  }, [load, initData, id]);

  // Ответ по прежнему клиенту под новым адресом не показывается.
  return loaded?.id === id ? loaded.result : null;
}

export function AdminError({ code }: { code: ClientAdminErrorCode }) {
  return <ErrorNote>{ERROR_TEXT[code]}</ErrorNote>;
}

const ERROR_TEXT: Record<ClientAdminErrorCode, string> = {
  unauthorized: "Не удалось подтвердить вход. Закройте страницу и откройте заново: команда /client в личке с ботом.",
  forbidden: "Недостаточно прав: раздел только для администраторов.",
  validation: "Проверьте заполненные поля.",
  conflict: "Данные изменил другой админ. Откройте страницу заново.",
  not_found: "Не найдено: возможно, запись удалили.",
  lead_already_linked: "Из этой заявки клиент уже создан.",
  lead_not_question: "Клиента создают только из вопроса с сайта, а это заявка на доставку.",
  tariff_invalid: "Тариф заполнен с ошибкой.",
  invite_unavailable: "Пригласить нельзя: контакт уже подключён или заблокирован, либо клиент не активен. Откройте карточку заново.",
  invite_no_chat: "Бот не может написать вам: откройте личку со служебным ботом, отправьте /start и нажмите ещё раз.",
  invite_not_configured: "Приглашения не настроены: не задан TELEGRAM_CLIENT_BOT_USERNAME.",
  server_error: "Не удалось выполнить запрос. Попробуйте ещё раз.",
};
