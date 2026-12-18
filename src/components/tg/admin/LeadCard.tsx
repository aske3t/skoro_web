"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { saveLeadNote, setLeadStage, type LeadChangeState } from "@/lib/clients/actions";
import type { ClientAdminErrorCode, ClientFieldErrorCode } from "@/lib/clients/constants";
import type { LeadView } from "@/lib/clients/view";
import { LEAD_NOTE_MAX, nextStages, STAGE_LABEL, type LeadNoteField, type QuestionStatus } from "@/lib/leads/stages";
import { AdminError, useInitData } from "./AdminShell";
import { TextField } from "./fields";
import { cardClass, hintClass, linkClass, primaryButton, secondaryButton, textButton } from "./ui";

const dateFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Prague", dateStyle: "short", timeStyle: "short" });
const formatDate = (iso: string) => dateFormat.format(new Date(iso));

const NOTE_TEXT: Record<LeadNoteField, { label: string; add: string }> = {
  note: { label: "Заметка", add: "+ Добавить заметку" },
  reason: { label: "Причина отказа", add: "+ Указать причину отказа" },
};

const STALE_TEXT = "Заявку уже изменил другой админ, изменения не сохранены. Ниже то, что сейчас.";

type Outcome = { lead: LeadView; changed: boolean };
type Failure = { code: ClientAdminErrorCode; field?: ClientFieldErrorCode };

/** Ответ action: заявка, ошибка поля `field` или общая ошибка. */
function readState(state: LeadChangeState | null, field: LeadNoteField): Outcome | Failure {
  if (state?.status === "ok") return { lead: state.lead, changed: state.changed };
  if (!state) return { code: "server_error" };
  return { code: state.code, field: state.fieldErrors?.[field] };
}

/**
 * Вопрос с сайта: контакты, статус, заметка «в решении», причина отказа и действия (P-55).
 * Одна карточка и в списке, и на странице заявки, куда ведёт кнопка из группы.
 */
export function LeadCard({
  lead,
  onChange,
  as: Tag = "li",
}: {
  lead: LeadView;
  onChange: (lead: LeadView) => void;
  as?: "li" | "article";
}) {
  const initData = useInitData();
  const [error, setError] = useState<ClientAdminErrorCode | null>(null);
  const [stale, setStale] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<ClientFieldErrorCode | undefined>();
  const [pending, startTransition] = useTransition();
  const status = lead.status as QuestionStatus;
  const open = lead.client === null;

  function apply({ lead: next, changed }: Outcome) {
    setError(null);
    setStale(!changed);
    onChange(next);
  }

  function toDeciding() {
    startTransition(async () => {
      setError(null);
      const result = readState(await setLeadStage(initData, lead.id, "deciding").catch(() => null), "reason");
      if ("lead" in result) apply(result);
      else setError(result.code);
    });
  }

  function decline() {
    startTransition(async () => {
      setError(null);
      setReasonError(undefined);
      const result = readState(await setLeadStage(initData, lead.id, "declined", reason).catch(() => null), "reason");
      if ("lead" in result) {
        setDeclining(false);
        apply(result);
      } else if (result.field) setReasonError(result.field);
      else setError(result.code);
    });
  }

  return (
    <Tag className={`px-4 py-3 ${cardClass}`}>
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

      <p className={`mt-2 text-sm ${hintClass}`}>
        {STAGE_LABEL[status] ?? lead.status}
        {lead.handledBy && lead.handledAt && ` · ${lead.handledBy}, ${formatDate(lead.handledAt)}`}
      </p>

      {/* Заметка правится «в решении»; после отказа или подписания остаётся для истории. */}
      {(status === "deciding" || lead.note) && (
        <NoteBlock lead={lead} field="note" editable={open && status === "deciding"} onSaved={apply} />
      )}
      {status === "declined" && !declining && (
        <NoteBlock lead={lead} field="reason" editable={open} onSaved={apply} />
      )}

      {stale && <p className={`mt-2 text-sm ${hintClass}`}>{STALE_TEXT}</p>}

      {lead.client && (
        <Link href={`/tg/admin/clients/${lead.client.id}`} prefetch={false} className={`mt-2 inline-block ${textButton}`}>
          Клиент: {lead.client.name} →
        </Link>
      )}

      {open && declining && (
        <div className="mt-3 space-y-2">
          <TextField
            name={`lead-${lead.id}-reason`}
            label={NOTE_TEXT.reason.label}
            value={reason}
            onChange={setReason}
            error={reasonError}
            maxLength={LEAD_NOTE_MAX}
            hint="Видна только в админке."
            multiline
            autoFocus
          />
          <button type="button" disabled={pending} onClick={decline} className={primaryButton}>
            Сохранить отказ
          </button>
          <button type="button" disabled={pending} onClick={() => setDeclining(false)} className={textButton}>
            Отмена
          </button>
        </div>
      )}

      {open && !declining && (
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
                onClick={() => {
                  if (stage === "deciding") return toDeciding();
                  setError(null);
                  setReasonError(undefined);
                  setReason(lead.declineReason ?? "");
                  setDeclining(true);
                }}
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
    </Tag>
  );
}

/** Текст админов к заявке: показ, «Изменить» и сохранение. Пустую заметку можно сохранить, причину — нет. */
function NoteBlock({
  lead,
  field,
  editable,
  onSaved,
}: {
  lead: LeadView;
  field: LeadNoteField;
  editable: boolean;
  onSaved: (outcome: Outcome) => void;
}) {
  const initData = useInitData();
  const saved = (field === "note" ? lead.note : lead.declineReason) ?? "";
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(saved);
  const [fieldError, setFieldError] = useState<ClientFieldErrorCode | undefined>();
  const [error, setError] = useState<ClientAdminErrorCode | null>(null);
  const [pending, startTransition] = useTransition();
  const { label, add } = NOTE_TEXT[field];

  function edit() {
    setText(saved);
    setFieldError(undefined);
    setError(null);
    setEditing(true);
  }

  function save() {
    startTransition(async () => {
      setFieldError(undefined);
      setError(null);
      const result = readState(await saveLeadNote(initData, lead.id, field, text).catch(() => null), field);
      if ("lead" in result) {
        setEditing(false);
        onSaved(result);
      } else if (result.field) setFieldError(result.field);
      else setError(result.code);
    });
  }

  if (editing && editable) {
    return (
      <div className="mt-3 space-y-2">
        <TextField
          name={`lead-${lead.id}-${field}`}
          label={label}
          value={text}
          onChange={setText}
          error={fieldError}
          maxLength={LEAD_NOTE_MAX}
          hint="Видна только в админке."
          multiline
          autoFocus
        />
        <div className="flex items-center gap-4">
          <button type="button" disabled={pending} onClick={save} className={`${secondaryButton} !w-auto`}>
            Сохранить
          </button>
          <button type="button" disabled={pending} onClick={() => setEditing(false)} className={textButton}>
            Отмена
          </button>
        </div>
        {error && <AdminError code={error} />}
      </div>
    );
  }

  if (!saved) {
    return editable ? (
      <button type="button" onClick={edit} className={`mt-2 block ${textButton}`}>
        {add}
      </button>
    ) : null;
  }

  return (
    <div className="mt-2">
      <p className={`text-sm ${hintClass}`}>{label}</p>
      <p className="whitespace-pre-line break-words text-[15px]">{saved}</p>
      {editable && (
        <button type="button" onClick={edit} className={textButton}>
          Изменить
        </button>
      )}
    </div>
  );
}
