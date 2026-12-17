"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { loadNewClientForm } from "@/lib/clients/actions";
import { AdminError, useAdminData } from "./AdminShell";
import { NewClientForm } from "./NewClientForm";
import { Hint, textButton } from "./ui";

/** Новый клиент: с нуля или из заявки. Из заявки, где клиент уже создан, ведёт в его карточку. */
export function NewClient({ leadId }: { leadId: string }) {
  const router = useRouter();
  const state = useAdminData(loadNewClientForm, leadId);
  const existingId = state?.status === "ok" && state.to === "client" ? state.clientId : null;

  useEffect(() => {
    if (existingId) router.replace(`/tg/admin/clients/${existingId}`);
  }, [existingId, router]);

  return (
    <>
      <Link href={leadId ? "/tg/admin/leads" : "/tg/admin/clients"} className={`mb-3 inline-block ${textButton}`}>
        {leadId ? "← Все заявки" : "← Все клиенты"}
      </Link>
      {state?.status === "error" && <AdminError code={state.code} />}
      {state?.status === "ok" && state.to === "form" && <NewClientForm slots={state.slots} lead={state.lead} />}
      {(!state || existingId) && <Hint>Загружаем…</Hint>}
    </>
  );
}
