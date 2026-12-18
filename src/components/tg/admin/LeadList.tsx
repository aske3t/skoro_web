"use client";

import { useState } from "react";
import { loadLeads } from "@/lib/clients/actions";
import type { LeadView } from "@/lib/clients/view";
import { QUESTION_STATUSES, type QuestionStatus } from "@/lib/leads/stages";
import { AdminNav } from "./AdminNav";
import { AdminError, useAdminData } from "./AdminShell";
import { LeadCard } from "./LeadCard";
import { focusClass, Hint, hintClass } from "./ui";

const TAB_LABEL: Record<QuestionStatus, string> = {
  new: "Новые",
  deciding: "В решении",
  declined: "Отказались",
  signed: "Подписаны",
};

/** Вопросы с сайта по статусам (P-55). Статусы, заметки и причины отказа ставят только здесь. */
export function LeadList() {
  const state = useAdminData(loadLeads);
  if (state?.status === "error") return <AdminError code={state.code} />;
  return (
    <>
      <AdminNav current="leads" />
      {state ? <Loaded initial={state.leads} /> : <Hint>Загружаем заявки…</Hint>}
    </>
  );
}

function Loaded({ initial }: { initial: LeadView[] }) {
  const [leads, setLeads] = useState(initial);
  const [tab, setTab] = useState<QuestionStatus>("new");
  const shown = leads.filter((lead) => lead.status === tab);

  return (
    <>
      <h1 className="text-xl font-semibold">Заявки</h1>
      <p className={`mb-3 mt-1 text-sm ${hintClass}`}>Вопросы с сайта. Заявки на доставку — в группе.</p>
      <div className="mb-4 flex flex-wrap gap-2">
        {QUESTION_STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            aria-pressed={status === tab}
            onClick={() => setTab(status)}
            className={`rounded-full px-3.5 py-2 text-sm ${focusClass} ${
              status === tab
                ? "bg-[var(--tg-theme-button-color,#2481cc)] text-[var(--tg-theme-button-text-color,#ffffff)]"
                : "bg-[var(--tg-theme-secondary-bg-color,#f1f1f4)]"
            }`}
          >
            {TAB_LABEL[status]}{" "}
            <span className="tabular-nums opacity-70">{leads.filter((lead) => lead.status === status).length}</span>
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <Hint>Здесь пусто.</Hint>
      ) : (
        <ul className="space-y-2">
          {shown.map((lead) => (
            <LeadCard
              key={lead.id}
              lead={lead}
              onChange={(next) => setLeads((prev) => prev.map((other) => (other.id === next.id ? next : other)))}
            />
          ))}
        </ul>
      )}
    </>
  );
}
