import { z } from "zod";
import { DELIVERY_AT_INPUT_MAX } from "../../leads/constants.ts";
import {
  ADDRESS_MAX,
  MESSAGE_MAX,
  NAME_MAX,
  PHONE_INPUT_MAX,
  normalizePhone,
  optionalText,
  type FieldErrorCode,
} from "../../leads/schema.ts";
import { composePhone } from "../../leads/phone-format.ts";
import { formatPragueDateTime, parsePragueLocal } from "../../orders/prague-time.ts";
import { BUYOUT_ORDER_REF_MAX, CITY_DELIVERY_FIELDS, CITY_DELIVERY_LABELS, DELIVERY_MODES } from "./constants.ts";
import { pointRolesSchema } from "../points.ts";
import type { BuyoutValue, FormKind, FormSummaryLine } from "./types.ts";

const UUID_INPUT_MAX = 64;
const AMOUNT_INPUT_MAX = 32;
/** «1200», «1 200», «1200,50». Три знака после запятой — скорее разделитель тысяч, чем haléře: ошибка. */
const AMOUNT_RE = /^\d{1,6}(?:[.,]\d{1,2})?$/;

function readAmount(text: string): number | null {
  const compact = text.replace(/[\s\u00a0]/g, "");
  if (!AMOUNT_RE.test(compact)) return null;
  const amount = Number(compact.replace(",", "."));
  return amount > 0 ? amount : null;
}

export type CityDeliveryValues = {
  pickupLocationId: string | null;
  pickupAddress: string | null;
  /** Пункт приёма клиента (своз, P-56); тогда `deliveryAddress` — `null`, адрес берётся из точки. */
  deliveryLocationId: string | null;
  deliveryAddress: string | null;
  recipientName: string | null;
  recipientPhone: string | null;
  /** `null` — как можно скорее. */
  deliveryAt: Date | null;
  comment: string | null;
  buyout: BuyoutValue | null;
};

// Сообщения ошибок zod — это коды, тексты живут в компоненте. Правила полей — из lib/leads.
const schema = z
  .object({
    pickupLocationId: optionalText(UUID_INPUT_MAX).pipe(z.uuid({ error: "invalid" }).nullable()),
    pickupAddress: optionalText(ADDRESS_MAX),
    deliveryLocationId: optionalText(UUID_INPUT_MAX).pipe(z.uuid({ error: "invalid" }).nullable()),
    deliveryAddress: optionalText(ADDRESS_MAX),
    recipientName: optionalText(NAME_MAX),
    recipientPhone: optionalText(PHONE_INPUT_MAX),
    deliveryMode: z.enum(DELIVERY_MODES, { error: "invalid" }).default("asap"),
    deliveryAt: optionalText(DELIVERY_AT_INPUT_MAX),
    comment: optionalText(MESSAGE_MAX),
    // Галочка формы: «on», если отмечена; без галочки поля выкупа не читаются вовсе.
    buyout: z.string().optional(),
    buyoutAmount: z.string().max(AMOUNT_INPUT_MAX, { error: "invalid" }).optional(),
    buyoutOrderRef: z.string().optional(),
  })
  .transform((form, ctx): CityDeliveryValues => {
    const fail = (path: string, message: FieldErrorCode) =>
      ctx.addIssue({ code: "custom", message, path: [path] });

    if (!form.pickupLocationId && !form.pickupAddress) fail("pickupAddress", "required");
    if (!form.deliveryLocationId && !form.deliveryAddress) fail("deliveryAddress", "required");
    // Один заказ — один забор и одна доставка (P-56): из точки в неё же не возят.
    if (form.pickupLocationId && form.pickupLocationId === form.deliveryLocationId) {
      fail("deliveryLocationId", "invalid");
    }

    let recipientPhone: string | null = null;
    if (form.recipientPhone) {
      // Как в заявке с сайта: номер без кода — чешский, ведущий 0 национального формата убирается.
      recipientPhone = normalizePhone(composePhone(form.recipientPhone));
      if (!recipientPhone) fail("recipientPhone", "invalid");
    }

    let deliveryAt: Date | null = null;
    if (form.deliveryMode === "at") {
      if (!form.deliveryAt) {
        fail("deliveryAt", "required");
      } else {
        deliveryAt = parsePragueLocal(form.deliveryAt);
        if (!deliveryAt) fail("deliveryAt", "invalid");
      }
    }

    let buyout: BuyoutValue | null = null;
    if (form.buyout) {
      const amountText = form.buyoutAmount?.trim() ?? "";
      const amount = amountText ? readAmount(amountText) : null;
      if (!amountText) fail("buyoutAmount", "required");
      else if (amount === null) fail("buyoutAmount", "invalid");

      const orderRef = form.buyoutOrderRef?.trim() || null;
      if (orderRef && Array.from(orderRef).length > BUYOUT_ORDER_REF_MAX) fail("buyoutOrderRef", "too_long");
      buyout = { amount: amount ?? 0, orderRef };
    }

    return {
      pickupLocationId: form.pickupLocationId,
      // Выбрана точка — адрес берётся из неё, введённый текст не используется.
      pickupAddress: form.pickupLocationId ? null : form.pickupAddress,
      deliveryLocationId: form.deliveryLocationId,
      deliveryAddress: form.deliveryLocationId ? null : form.deliveryAddress,
      recipientName: form.recipientName,
      recipientPhone,
      deliveryAt,
      comment: form.comment,
      buyout,
    };
  });

// Снимок из `orders.form_data`: те же значения, время — строкой ISO. Лишние поля
// (точки, слот, оплата — их дописывает заказ) не мешают. У снимков до P-56 пункта приёма нет.
const snapshotSchema = z
  .object({
    pickupLocationId: z.string().nullable(),
    pickupAddress: z.string().nullable(),
    deliveryLocationId: z.string().nullable().default(null),
    deliveryAddress: z.string().nullable(),
    recipientName: z.string().nullable(),
    recipientPhone: z.string().nullable(),
    deliveryAt: z.iso.datetime().nullable(),
    comment: z.string().nullable(),
    // У снимков до ADR-0008 выкупа нет.
    buyout: z.object({ amount: z.number(), orderRef: z.string().nullable() }).nullable().default(null),
  })
  .transform((s): CityDeliveryValues => ({ ...s, deliveryAt: s.deliveryAt ? new Date(s.deliveryAt) : null }));

export const cityDelivery: FormKind<CityDeliveryValues> = {
  fields: CITY_DELIVERY_FIELDS,
  schema,
  // Строго: опечатка в `form_defaults` не должна молча отключать фиксированную точку забора.
  // «Куда» по умолчанию — пункт приёма клиента: так устроена услуга «Забор» (ADR-0008 §8).
  defaultsSchema: z.strictObject({
    pickupLocationId: z.uuid().optional(),
    pickupAddress: z.string().trim().min(1).max(ADDRESS_MAX).optional(),
    deliveryLocationId: z.uuid().optional(),
    // Роли точек в этой услуге (P-59): какие точки клиента здесь «Откуда», а какие «Куда».
    points: pointRolesSchema.optional(),
  }),

  toTariffRequest(values, slotSlug) {
    return { slotSlug, locationId: values.pickupLocationId, buyout: values.buyout !== null };
  },

  summarize(values, context) {
    const labels = CITY_DELIVERY_LABELS;
    const lines: FormSummaryLine[] = [
      { field: "pickup", label: labels.pickup, value: context.pickupLocationName ?? values.pickupAddress ?? "" },
      {
        field: "deliveryAddress",
        label: labels.deliveryAddress,
        value: context.deliveryLocationName ?? values.deliveryAddress ?? "",
      },
      {
        field: "deliveryTime",
        label: labels.deliveryTime,
        value: values.deliveryAt ? formatPragueDateTime(values.deliveryAt) : labels.asap,
      },
    ];
    if (values.recipientName) {
      lines.push({ field: "recipientName", label: labels.recipientName, value: values.recipientName });
    }
    if (values.recipientPhone) {
      lines.push({ field: "recipientPhone", label: labels.recipientPhone, value: values.recipientPhone });
    }
    if (values.comment) {
      lines.push({ field: "comment", label: labels.comment, value: values.comment });
    }
    if (values.buyout) {
      const { amount, orderRef } = values.buyout;
      lines.push({
        field: "buyout",
        label: `💰 ${labels.buyout}`,
        value: orderRef ? `${amount} Kč, заказ №${orderRef}` : `${amount} Kč`,
      });
    }
    return lines;
  },

  deliveryAt(values) {
    return values.deliveryAt;
  },

  pickupLocationId(values) {
    return values.pickupLocationId;
  },

  deliveryLocationId(values) {
    return values.deliveryLocationId;
  },

  orderColumns(values, context) {
    return {
      fromAddress: context.pickupAddress ?? values.pickupAddress ?? "",
      toAddress: context.deliveryAddress ?? values.deliveryAddress ?? "",
      recipientContact: [values.recipientName, values.recipientPhone].filter(Boolean).join(", ") || null,
      comment: values.comment,
    };
  },

  buyout(values) {
    return values.buyout;
  },

  snapshot(values) {
    return { ...values, deliveryAt: values.deliveryAt?.toISOString() ?? null };
  },

  fromSnapshot(snapshot) {
    const parsed = snapshotSchema.safeParse(snapshot);
    return parsed.success ? parsed.data : null;
  },
};
