import { z } from "zod";
import { ADDRESS_MAX, EMAIL_MAX, ICO_LENGTH, PHONE_INPUT_MAX } from "../leads/constants.ts";
import { isValidIco, normalizeIco } from "../leads/ico.ts";
import { composePhone } from "../leads/phone-format.ts";
import { normalizePhone, optionalText } from "../leads/schema.ts";
import { CLIENT_NAME_MAX, CLIENT_PAYMENT_METHODS, CONTACT_NAME_MAX, LOCATION_NAME_MAX } from "./constants.ts";

// Данные клиента из админки (ADR-0007 §3). Телефон, email и IČO проверяются как в форме заявки.
// Сообщения ошибок zod — коды ClientFieldErrorCode, тексты живут в компоненте.

const ICO_INPUT_MAX = ICO_LENGTH * 2; // с пробелами: «452 74 649»

const requiredText = (max: number) =>
  z.string({ error: "required" }).trim().min(1, "required").max(max, "too_long");

function toPhone(raw: string, ctx: z.RefinementCtx): string {
  // Номер без кода страны — чешский, ведущий 0 национального формата убирается.
  const phone = normalizePhone(composePhone(raw));
  if (phone) return phone;
  ctx.addIssue({ code: "custom", message: "invalid" });
  return z.NEVER;
}

const requiredPhone = requiredText(PHONE_INPUT_MAX).transform(toPhone);
const optionalPhone = optionalText(PHONE_INPUT_MAX).transform((raw, ctx) => (raw ? toPhone(raw, ctx) : null));

const optionalEmail = optionalText(EMAIL_MAX)
  .transform((raw) => raw?.toLowerCase() ?? null)
  .pipe(z.email({ error: "invalid" }).nullable());

const ico = requiredText(ICO_INPUT_MAX).transform((raw, ctx) => {
  const value = normalizeIco(raw);
  if (isValidIco(value)) return value;
  ctx.addIssue({ code: "custom", message: "invalid" });
  return z.NEVER;
});

const clientFields = {
  name: requiredText(CLIENT_NAME_MAX),
  email: optionalEmail,
  phone: optionalPhone,
  defaultPaymentMethod: z.enum(CLIENT_PAYMENT_METHODS, { error: "invalid" }),
};

/** IČO обязателен у компании (как `check` в БД), у частного лица отбрасывается. */
export const clientSchema = z.discriminatedUnion(
  "type",
  [
    z.object({ type: z.literal("company"), ...clientFields, ico }),
    z.object({ type: z.literal("person"), ...clientFields, ico: z.unknown().transform(() => null) }),
  ],
  { error: "invalid" },
);

/** Телефон контакта обязателен: по нему звонят курьер и менеджер. Без email не придут письма о статусах. */
export const contactSchema = z.object({
  name: requiredText(CONTACT_NAME_MAX),
  phone: requiredPhone,
  email: optionalEmail,
});

// Координаты приходят от подсказки адреса, а не от человека: непригодные просто отбрасываются.
const coordinate = (limit: number) => z.number().min(-limit).max(limit).nullable().catch(null);

const locationFields = z.object({
  name: requiredText(LOCATION_NAME_MAX),
  address: requiredText(ADDRESS_MAX),
  latitude: coordinate(90),
  longitude: coordinate(180),
  contactName: optionalText(CONTACT_NAME_MAX),
  contactPhone: optionalPhone,
});

function pairCoordinates<T extends { latitude: number | null; longitude: number | null }>(location: T): T {
  const complete = location.latitude !== null && location.longitude !== null;
  return complete ? location : { ...location, latitude: null, longitude: null };
}

export const locationSchema = locationFields.transform(pairCoordinates);

/** Новый клиент без опции: её проверке нужны слоты из БД (option.ts). `id` выдаёт форма. */
export const newClientSchema = z.object({
  id: z.uuid({ error: "invalid" }),
  leadId: z.uuid({ error: "invalid" }).nullish().transform((id) => id ?? null),
  client: clientSchema,
  contacts: z.array(contactSchema, { error: "required" }).min(1, "required"),
  locations: z.array(locationFields.extend({ id: z.uuid({ error: "invalid" }) }).transform(pairCoordinates)),
});

export type ClientData = z.output<typeof clientSchema>;
export type ContactData = z.output<typeof contactSchema>;
export type LocationData = z.output<typeof locationSchema>;
