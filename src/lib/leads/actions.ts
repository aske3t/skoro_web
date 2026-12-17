"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadSlotData } from "../orders/queries.ts";
import { lookupIco } from "./ares";
import { PHOTO_MAX_BYTES } from "./constants";
import { evaluateDeliveryTime } from "./delivery-time.ts";
import { LEAD_NOTIFICATION_COLUMNS, notifyNewLead } from "./notify";
import { composePhone } from "./phone-format";
import { checkPhoto, type PhotoUpload } from "./photo";
import { saveLeadCard } from "./question-leads.ts";
import {
  getFieldErrors,
  type FieldErrorCode,
  leadSchema,
  type LeadFormState,
  type LeadFormValues,
} from "./schema";
import {
  getClientIp,
  hashIp,
  isFilledTooFast,
  isRateLimited,
} from "./spam";

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

function readValues(formData: FormData): LeadFormValues {
  return {
    kind: field(formData, "kind") === "question" ? "question" : "delivery",
    firstName: field(formData, "firstName"),
    lastName: field(formData, "lastName"),
    email: field(formData, "email"),
    phone: field(formData, "phone"),
    message: field(formData, "message"),
    pickupAddress: field(formData, "pickupAddress"),
    deliveryAddress: field(formData, "deliveryAddress"),
    deliveryMode: field(formData, "deliveryMode"),
    deliveryAt: field(formData, "deliveryAt"),
    recipientName: field(formData, "recipientName"),
    recipientPhone: field(formData, "recipientPhone"),
    recipientIsCustomer: field(formData, "recipientIsCustomer"),
    paymentMethod: field(formData, "paymentMethod"),
    customerType: field(formData, "customerType"),
    ico: field(formData, "ico"),
  };
}

/** Необязательное фото: пустой input — не ошибка. Тип проверяется по байтам. */
async function readPhoto(
  formData: FormData,
): Promise<{ photo?: PhotoUpload; error?: FieldErrorCode }> {
  const file = formData.get("photo");
  if (!(file instanceof File) || file.size === 0) return {};
  if (file.size > PHOTO_MAX_BYTES) return { error: "too_large" };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkPhoto(bytes);
  if (!check.ok) return { error: check.code };
  return { photo: { bytes, type: check.type } };
}

export async function submitLead(
  _prev: LeadFormState,
  formData: FormData,
): Promise<LeadFormState> {
  // Боту отвечаем успехом, чтобы он не подбирал обход.
  if (field(formData, "website")) return { status: "success" };
  if (isFilledTooFast(field(formData, "elapsedMs"))) {
    return { status: "success" };
  }

  const values = readValues(formData);
  const parsed = leadSchema.safeParse({
    ...values,
    // Номер без кода страны считается чешским; дальше схема нормализует его в E.164.
    phone: composePhone(values.phone),
    recipientPhone: composePhone(values.recipientPhone),
    kind: formData.get("kind") ?? undefined,
    utm: field(formData, "utm"),
  });

  // Фото есть только у доставки; ошибку показываем вместе с ошибками остальных полей.
  const { photo, error: photoError } =
    values.kind === "delivery" ? await readPhoto(formData) : {};

  if (!parsed.success || photoError) {
    return {
      status: "error",
      code: "validation",
      fieldErrors: {
        ...(parsed.success ? {} : getFieldErrors(parsed.error)),
        ...(photoError ? { photo: photoError } : {}),
      },
      values,
    };
  }
  const lead = parsed.data;

  try {
    const ip = getClientIp(await headers());
    const ipHash = ip ? hashIp(ip) : null;
    const supabase = createAdminClient();

    if (ipHash && (await isRateLimited(supabase, ipHash))) {
      return { status: "error", code: "rate_limited", values };
    }

    // Выбранное время сверяется с рабочими часами. Справочники не прочитались — заявку не теряем.
    // «Как можно скорее» принимается и ночью: заявка — первый контакт, запрет только для заказов.
    if (lead.deliveryAt) {
      const slotData = await loadSlotData(supabase);
      const check = slotData && evaluateDeliveryTime(new Date(), lead.deliveryAt, slotData);
      if (check?.status === "past" || check?.status === "outside_hours") {
        return {
          status: "error",
          code: "validation",
          fieldErrors: { deliveryAt: check.status },
          values,
        };
      }
    }

    // IČO компании сверяется с ARES. Фирмы нет или она закрыта — ошибка поля.
    // ARES недоступен — заявку не теряем: принимаем по контрольной сумме, ico_verified = false.
    let companyName: string | null = null;
    let icoVerified: boolean | null = null;
    if (lead.customerType === "company" && lead.ico) {
      const ares = await lookupIco(lead.ico);
      if (ares.status === "not_found" || ares.status === "inactive") {
        return {
          status: "error",
          code: "validation",
          fieldErrors: { ico: ares.status },
          values,
        };
      }
      icoVerified = ares.status === "found";
      companyName = ares.status === "found" ? ares.name : null;
    }

    const { data, error } = await supabase
      .from("leads")
      .insert({
        kind: lead.kind,
        first_name: lead.firstName,
        last_name: lead.lastName,
        email: lead.email,
        phone: lead.phone,
        message: lead.message,
        pickup_address: lead.pickupAddress,
        delivery_address: lead.deliveryAddress,
        delivery_at: lead.deliveryAt?.toISOString() ?? null,
        recipient_name: lead.recipientName,
        recipient_phone: lead.recipientPhone,
        payment_method: lead.paymentMethod,
        customer_type: lead.customerType,
        ico: lead.ico,
        company_name: companyName,
        ico_verified: icoVerified,
        utm: lead.utm,
        ip_hash: ipHash,
      })
      .select(LEAD_NOTIFICATION_COLUMNS)
      .single();
    if (error) throw error;

    after(async () => {
      const card = await notifyNewLead(data, photo);
      if (card) await saveLeadCard(supabase, data.id, card);
    });
    return { status: "success" };
  } catch (error) {
    console.error("[leads] submit failed:", error);
    return { status: "error", code: "server_error", values };
  }
}
