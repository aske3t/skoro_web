"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { openAdmin } from "@/lib/clients/actions";
import { AdminError, useAdminData } from "./AdminShell";
import { Hint } from "./ui";

/** Точка входа прямой ссылки: куда идти, решает сервер по подписанному `start_param`. */
export function AdminStart() {
  const router = useRouter();
  const state = useAdminData(openAdmin);

  useEffect(() => {
    if (state?.status !== "ok") return;
    // replace: «назад» не должно возвращать на точку входа, она сразу уведёт обратно.
    if (state.to === "clients") router.replace("/tg/admin/clients");
    else if (state.to === "client") router.replace(`/tg/admin/clients/${state.clientId}`);
    else router.replace(`/tg/admin/clients/new?lead=${state.leadId}`);
  }, [state, router]);

  return state?.status === "error" ? <AdminError code={state.code} /> : <Hint>Загружаем…</Hint>;
}
