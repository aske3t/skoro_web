"use client";

import Link from "next/link";
import { useState } from "react";
import { loadLead } from "@/lib/clients/actions";
import type { LeadView } from "@/lib/clients/view";
import { AdminNav } from "./AdminNav";
import { AdminError, useAdminData } from "./AdminShell";
import { LeadCard } from "./LeadCard";
import { focusClass, Hint, linkClass } from "./ui";

/** Одна заявка: сюда ведёт кнопка «📋 Открыть заявку» под вопросом в группе. */
export function LeadPage({ leadId }: { leadId: string }) {
  const state = useAdminData(loadLead, leadId);
  return (
    <>
      <AdminNav current="leads" />
      <Link href="/tg/admin/leads" className={`mb-3 inline-block rounded py-1 text-[15px] ${linkClass} ${focusClass}`}>
        ← Все заявки
      </Link>
      {!state && <Hint>Загружаем заявку…</Hint>}
      {state?.status === "error" && <AdminError code={state.code} />}
      {state?.status === "ok" && <Loaded key={state.lead.id} initial={state.lead} />}
    </>
  );
}

function Loaded({ initial }: { initial: LeadView }) {
  const [lead, setLead] = useState(initial);
  return <LeadCard as="article" lead={lead} onChange={setLead} />;
}
