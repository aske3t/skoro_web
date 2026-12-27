"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { ClientAdminErrorCode, ClientFieldErrors } from "@/lib/clients/constants";
import {
  cancelOrderBeforePrice,
  confirmOrderPrice,
  loadOrder,
  setOrderPrice,
  type OrderChangeState,
} from "@/lib/clients/order-actions";
import type { OrderAdminView } from "@/lib/clients/order-view";
import { formatCzk, isAwaitingPrice, offerStamp, PRICE_NOTE_MAX } from "@/lib/orders/price-state";
import type { ClientNotifyResult } from "@/lib/telegram/order-notify";
import { AdminNav } from "./AdminNav";
import { AdminError, useAdminData, useInitData } from "./AdminShell";
import { TextField } from "./fields";
import { PAYMENT_LABEL } from "./labels";
import {
  cardClass,
  dangerClass,
  hintClass,
  linkClass,
  primaryButton,
  secondaryButton,
  Section,
  textButton,
  Hint,
} from "./ui";

const dateFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Prague", dateStyle: "short", timeStyle: "short" });
const formatDate = (iso: string | null) => (iso ? dateFormat.format(new Date(iso)) : "");

const STALE_TEXT = "Заказ уже изменился, действие не выполнено. Ниже то, что сейчас.";

/** Заказ с договорной ценой (ADR-0008 §6): сюда ведёт «📝 Открыть заказ» в чате админов. */
export function OrderPage({ orderId }: { orderId: string }) {
  const state = useAdminData(loadOrder, orderId);
  return (
    <>
      <AdminNav />
      {!state && <Hint>Загружаем заказ…</Hint>}
      {state?.status === "error" && <AdminError code={state.code} />}
      {state?.status === "ok" && <Loaded key={state.order.id} initial={state.order} />}
    </>
  );
}

type Notice = { kind: "stale" } | { kind: "delivery"; delivery: ClientNotifyResult } | { kind: "agreed" } | { kind: "cancelled" };

function Loaded({ initial }: { initial: OrderAdminView }) {
  const [order, setOrder] = useState(initial);
  const [notice, setNotice] = useState<Notice | null>(null);

  /** Ответ action: новый вид заказа и что сказать админу. `false` — ошибка, её показывает вызвавший. */
  function apply(state: OrderChangeState | null, success: Notice | null): ClientAdminErrorCode | ClientFieldErrors | null {
    if (!state) return "server_error";
    if (state.status === "error") return state.fieldErrors ?? state.code;
    setOrder(state.order);
    if (!state.changed) setNotice({ kind: "stale" });
    else if (state.delivery) setNotice({ kind: "delivery", delivery: state.delivery });
    else setNotice(success);
    return null;
  }

  return (
    <>
      <OrderSummary order={order} />
      <Section title="Цена">
        <div className={`px-4 py-3 ${cardClass}`}>
          <PriceState order={order} />
          {notice && <NoticeText notice={notice} />}
          <PriceActions order={order} apply={apply} />
        </div>
      </Section>
    </>
  );
}

function OrderSummary({ order }: { order: OrderAdminView }) {
  return (
    <article className={`px-4 py-3 ${cardClass}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="min-w-0 break-words text-[17px] font-semibold">
          Заказ{order.number !== null && ` №${order.number}`} · {order.optionName}
        </h1>
        <p className={`shrink-0 text-sm ${hintClass}`}>{formatDate(order.createdAt)}</p>
      </div>
      <p className="mt-1 text-[15px]">
        {order.clientId ? (
          <Link href={`/tg/admin/clients/${order.clientId}`} prefetch={false} className={linkClass}>
            {order.clientName}
          </Link>
        ) : (
          order.clientName
        )}
        {" · "}
        {order.contactName}
        {order.contactPhone && (
          <>
            {", "}
            <a href={`tel:${order.contactPhone}`} className={linkClass}>
              {order.contactPhone}
            </a>
          </>
        )}
      </p>
      <dl className="mt-3 space-y-2">
        {order.summary.map((line, i) => (
          <div key={i}>
            <dt className={`text-sm ${hintClass}`}>{line.label}</dt>
            <dd className="whitespace-pre-line break-words text-[15px]">{line.value}</dd>
          </div>
        ))}
        <div>
          <dt className={`text-sm ${hintClass}`}>Оплата</dt>
          <dd className="text-[15px]">{PAYMENT_LABEL[order.paymentMethod] ?? order.paymentMethod}</dd>
        </div>
      </dl>
      {(order.photoUrl || order.videoUrl) && (
        <p className="mt-3 flex gap-4 text-[15px]">
          {order.photoUrl && (
            <a href={order.photoUrl} target="_blank" rel="noreferrer" className={linkClass}>
              🖼 Фото
            </a>
          )}
          {order.videoUrl && (
            <a href={order.videoUrl} target="_blank" rel="noreferrer" className={linkClass}>
              🎥 Видео
            </a>
          )}
        </p>
      )}
    </article>
  );
}

const kc = (value: number) => `${formatCzk(value)} Kč`;

/** Что с ценой сейчас и кто что сделал. */
function PriceState({ order }: { order: OrderAdminView }) {
  const { deal } = order;
  const setBy = [order.setByName, formatDate(deal.setAt)].filter(Boolean).join(", ");
  const note = deal.note && <p className="mt-1 whitespace-pre-line break-words text-[15px]">Комментарий клиенту: {deal.note}</p>;

  if (order.status === "cancelled") {
    const who = order.cancelledBy === "client" ? "клиентом" : order.cancelledBy === "admin" ? "админом" : "";
    const declined = order.cancelledBy === "client" && deal.state === "awaiting_confirmation" && deal.offered !== null;
    return (
      <p className={`text-[15px] ${dangerClass}`}>
        {declined ? `Клиент отказался от цены ${kc(deal.offered as number)}. ` : ""}
        Заказ отменён {who}
        {order.cancelledAt && `, ${formatDate(order.cancelledAt)}`}.
      </p>
    );
  }

  switch (deal.state) {
    case "fixed":
      return <p className="text-[15px]">Цена по тарифу: {order.price !== null ? kc(order.price) : "—"}.</p>;
    case "awaiting_price":
      return (
        <p className="text-[15px]">
          Цену ещё не назначили. <span className={hintClass}>Курьеры заказ не видят, клиент ждёт.</span>
        </p>
      );
    case "awaiting_confirmation":
      return (
        <div className="text-[15px]">
          <p>
            Предложено: <b>{deal.offered !== null ? kc(deal.offered) : "—"}</b>
            {setBy && <span className={`text-sm ${hintClass}`}> · {setBy}</span>}
          </p>
          {note}
          <p className={`mt-1 ${hintClass}`}>Ждём подтверждения клиента в боте.</p>
        </div>
      );
    case "agreed": {
      const who =
        deal.confirmedBy === "admin"
          ? `подтвердил(а) за клиента${order.confirmedByName ? ` ${order.confirmedByName}` : ""}`
          : `подтвердил клиент${order.confirmedByName ? ` (${order.confirmedByName})` : ""}`;
      return (
        <div className="text-[15px]">
          <p>
            Согласовано: <b>{order.price !== null ? kc(order.price) : "—"}</b>
          </p>
          <p className={`text-sm ${hintClass}`}>
            {who}
            {deal.confirmedAt && `, ${formatDate(deal.confirmedAt)}`}
            {setBy && ` · цену назначил(а) ${setBy}`}
          </p>
          {note}
          <p className="mt-2">
            {order.cardUrl ? (
              <a href={order.cardUrl} className={linkClass}>
                Карточка в группе курьеров →
              </a>
            ) : (
              <span className={hintClass}>Карточка уходит в группу курьеров.</span>
            )}
          </p>
          <p className={`text-sm ${hintClass}`}>Дальше заказ ведут кнопки карточки.</p>
        </div>
      );
    }
  }
}

const CHANNEL_TEXT: Record<string, string> = {
  sent: "отправлено",
  already: "уже было отправлено",
  busy: "отправляется",
  skipped: "нет",
  failed: "не дошло",
  exhausted: "не дошло",
};

function NoticeText({ notice }: { notice: Notice }) {
  if (notice.kind === "stale") return <p className={`mt-2 text-sm ${hintClass}`}>{STALE_TEXT}</p>;
  if (notice.kind === "agreed") return <p className="mt-2 text-sm">Цена согласована: заказ уходит курьерам, клиенту — письмо и сообщение.</p>;
  if (notice.kind === "cancelled") return <p className="mt-2 text-sm">Заказ отменён, клиенту — сообщение и письмо.</p>;

  const { telegram, email } = notice.delivery;
  const telegramLost = telegram === "failed" || telegram === "exhausted" || telegram === "skipped";
  return (
    <div className="mt-2 text-sm" role="status">
      <p>
        Цена клиенту: Telegram — {CHANNEL_TEXT[telegram] ?? telegram}, письмо — {CHANNEL_TEXT[email] ?? email}.
      </p>
      {telegramLost && (
        <p className={dangerClass}>
          {telegram === "skipped"
            ? "У контакта нет Telegram: сообщите цену по телефону и подтвердите за клиента."
            : "Сообщение в Telegram не дошло — возможно, клиент заблокировал бота. Позвоните клиенту."}
        </p>
      )}
    </div>
  );
}

type Step = "idle" | "price" | "confirm" | "cancel";

function PriceActions({
  order,
  apply,
}: {
  order: OrderAdminView;
  apply: (state: OrderChangeState | null, success: Notice | null) => ClientAdminErrorCode | ClientFieldErrors | null;
}) {
  const initData = useInitData();
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState<ClientAdminErrorCode | null>(null);
  const [pending, startTransition] = useTransition();
  const { deal } = order;
  const open = order.status === "new" && isAwaitingPrice(deal.state);
  if (!open) return null;

  function run(action: () => Promise<OrderChangeState>, success: Notice | null, onFieldErrors?: (errors: ClientFieldErrors) => void) {
    startTransition(async () => {
      setError(null);
      const result = apply(await action().catch(() => null), success);
      if (result === null) setStep("idle");
      else if (typeof result === "string") setError(result);
      else if (onFieldErrors) onFieldErrors(result);
      else setError("validation");
    });
  }

  const stamp = offerStamp(deal.setAt);

  return (
    <div className="mt-3 space-y-2">
      {step === "price" && (
        <PriceForm
          order={order}
          pending={pending}
          onCancel={() => setStep("idle")}
          onSubmit={(fields, onFieldErrors) => run(() => setOrderPrice(initData, order.id, fields), null, onFieldErrors)}
        />
      )}

      {step === "confirm" && deal.offered !== null && stamp !== null && (
        <Ask
          question={`Клиент согласился на ${kc(deal.offered)}? Заказ сразу уйдёт курьерам, в заказе останется, что подтвердили вы.`}
          yes="Да, подтвердить"
          pending={pending}
          onYes={() => run(() => confirmOrderPrice(initData, order.id, stamp), { kind: "agreed" })}
          onNo={() => setStep("idle")}
        />
      )}

      {step === "cancel" && (
        <Ask
          question="Отменить заказ? Клиент получит сообщение и письмо."
          yes="Да, отменить заказ"
          pending={pending}
          onYes={() => run(() => cancelOrderBeforePrice(initData, order.id), { kind: "cancelled" })}
          onNo={() => setStep("idle")}
        />
      )}

      {step === "idle" && (
        <>
          {deal.state === "awaiting_price" ? (
            <button type="button" onClick={() => setStep("price")} className={primaryButton}>
              Назначить цену
            </button>
          ) : (
            <>
              <button type="button" onClick={() => setStep("confirm")} className={primaryButton}>
                Подтвердить за клиента
              </button>
              <button type="button" onClick={() => setStep("price")} className={secondaryButton}>
                Изменить цену
              </button>
            </>
          )}
          <button type="button" onClick={() => setStep("cancel")} className={`block ${textButton} ${dangerClass}`}>
            Отменить заказ
          </button>
        </>
      )}

      {error && <AdminError code={error} />}
    </div>
  );
}

function PriceForm({
  order,
  pending,
  onSubmit,
  onCancel,
}: {
  order: OrderAdminView;
  pending: boolean;
  onSubmit: (fields: { price: string; note: string }, onFieldErrors: (errors: ClientFieldErrors) => void) => void;
  onCancel: () => void;
}) {
  const [price, setPrice] = useState(order.deal.offered !== null ? formatCzk(order.deal.offered) : "");
  const [note, setNote] = useState(order.deal.note ?? "");
  const [errors, setErrors] = useState<ClientFieldErrors>({});
  const resend = order.deal.state === "awaiting_confirmation";

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        setErrors({});
        onSubmit({ price, note }, setErrors);
      }}
    >
      <TextField
        name={`order-${order.id}-price`}
        label="Цена, Kč"
        kind="price"
        value={price}
        onChange={setPrice}
        error={errors.price}
        placeholder="450"
        autoFocus
      />
      <TextField
        name={`order-${order.id}-note`}
        label="Комментарий для клиента"
        value={note}
        onChange={setNote}
        error={errors.note}
        maxLength={PRICE_NOTE_MAX}
        optional
        hint="Клиент увидит его вместе с ценой."
        multiline
      />
      {resend && <p className={`text-sm ${hintClass}`}>Клиенту придёт новая цена, кнопки прежней перестанут работать.</p>}
      <button type="submit" disabled={pending} className={primaryButton}>
        Отправить цену клиенту
      </button>
      <button type="button" disabled={pending} onClick={onCancel} className={textButton}>
        Отмена
      </button>
    </form>
  );
}

function Ask({
  question,
  yes,
  pending,
  onYes,
  onNo,
}: {
  question: string;
  yes: string;
  pending: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-[15px]">{question}</p>
      <button type="button" disabled={pending} onClick={onYes} className={primaryButton}>
        {yes}
      </button>
      <button type="button" disabled={pending} onClick={onNo} className={textButton}>
        Нет
      </button>
    </div>
  );
}
