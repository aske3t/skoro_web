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
    else if (state.to === "lead") router.replace(`/tg/admin/leads/${state.leadId}`);
    else router.replace(`/tg/admin/orders/${state.orderId}`);
  }, [state, router]);

  return state?.status === "error" ? <AdminError code={state.code} /> : <Hint>Загружаем…</Hint>;
}
