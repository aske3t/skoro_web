"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { loadLeads, setLeadStage } from "@/lib/clients/actions";
import type { ClientAdminErrorCode } from "@/lib/clients/constants";
import type { LeadView } from "@/lib/clients/view";
import { nextStages, QUESTION_STATUSES, STAGE_LABEL, type ManualStage, type QuestionStatus } from "@/lib/leads/stages";
import { AdminNav } from "./AdminNav";
import { AdminError, useAdminData, useInitData } from "./AdminShell";
import { cardClass, focusClass, Hint, hintClass, linkClass, primaryButton, secondaryButton, textButton } from "./ui";

const TAB_LABEL: Record<QuestionStatus, string> = {
  new: "Новые",
  deciding: "В решении",
  declined: "Отказались",
  signed: "Подписаны",
};

const dateFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Prague", dateStyle: "short", timeStyle: "short" });
const formatDate = (iso: string) => dateFormat.format(new Date(iso));

/** Вопросы с сайта по статусам (P-55). Статусы те же, что у кнопок под заявкой в группе. */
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

function LeadCard({ lead, onChange }: { lead: LeadView; onChange: (lead: LeadView) => void }) {
  const initData = useInitData();
  const [error, setError] = useState<ClientAdminErrorCode | null>(null);
  const [pending, startTransition] = useTransition();

  function change(stage: ManualStage) {
    startTransition(async () => {
      setError(null);
      const state = await setLeadStage(initData, lead.id, stage).catch(() => null);
      // Статус мог сменить другой админ: сервер вернёт то, что сейчас в базе.
      if (state?.status === "ok") onChange(state.lead);
      else setError(state?.code ?? "server_error");
    });
  }

  return (
    <li className={`px-4 py-3 ${cardClass}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="min-w-0 break-words font-medium">{lead.name ?? "Без имени"}</h2>
        <p className={`shrink-0 text-sm ${hintClass}`}>
          {lead.number !== null && `№${lead.number} · `}
          {formatDate(lead.createdAt)}
        </p>
      </div>
      {lead.phone && (
        <p className="text-[15px]">
          <a href={`tel:${lead.phone}`} className={linkClass}>
            {lead.phone}
          </a>
        </p>
      )}
      <p className="break-words text-[15px]">{lead.email}</p>
      {lead.message && <p className="mt-2 whitespace-pre-line break-words text-[15px]">{lead.message}</p>}
      {lead.handledBy && lead.handledAt && (
        <p className={`mt-2 text-sm ${hintClass}`}>
          Отметил(а): {lead.handledBy}, {formatDate(lead.handledAt)}
        </p>
      )}
      {lead.client ? (
        <Link href={`/tg/admin/clients/${lead.client.id}`} prefetch={false} className={`mt-2 inline-block ${textButton}`}>
          Клиент: {lead.client.name} →
        </Link>
      ) : (
        <div className="mt-3 space-y-2">
          <Link href={`/tg/admin/clients/new?lead=${lead.id}`} prefetch={false} className={primaryButton}>
            Сделать клиентом
          </Link>
          <div className="flex gap-2">
            {nextStages(lead.status).map((stage) => (
              <button
                key={stage}
                type="button"
                disabled={pending}
                onClick={() => change(stage)}
                className={`${secondaryButton} whitespace-nowrap !px-3`}
              >
                {STAGE_LABEL[stage]}
              </button>
            ))}
          </div>
        </div>
      )}
      {error && (
        <div className="mt-2 text-[15px]">
          <AdminError code={error} />
        </div>
      )}
    </li>
  );
}
