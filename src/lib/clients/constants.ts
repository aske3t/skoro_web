// Без zod: модуль импортируют страницы админки, схемы живут в schema.ts и option.ts.
import { COMPANY_NAME_MAX, NAME_MAX } from "../leads/constants.ts";

// Лимиты совпадают с check-ограничениями в миграциях client_options и lead_stages_location_note.
export const CLIENT_NAME_MAX = COMPANY_NAME_MAX;
export const CONTACT_NAME_MAX = NAME_MAX;
export const LOCATION_NAME_MAX = 200;
export const LOCATION_NOTE_MAX = 1000;
/** Название услуги клиента: `service_options.name` (check 1–200). */
export const SERVICE_NAME_MAX = 200;

export const CLIENT_PAYMENT_METHODS = ["invoice", "cash"] as const;
export const TARIFF_KINDS = ["slot_table", "flat"] as const;
export type TariffKindName = (typeof TARIFF_KINDS)[number];

/** Опция, с которой создаётся клиент (ADR-0007 §3): пока одна общая в каталоге. */
export const DEFAULT_OPTION_SLUG = "city_delivery";
export const DEFAULT_OPTION_FORM_KIND = "city_delivery";

/** Вид формы в «➕ Услуга»: доставка по городу или «Задача» с договорной ценой (P-62). */
export const SERVICE_FORM_KINDS = ["city_delivery", "task"] as const;
export type ServiceFormKind = (typeof SERVICE_FORM_KINDS)[number];

/** Ответы Server Actions админки. Тексты живут в компонентах. */
export type ClientAdminErrorCode =
  | "unauthorized" // `initData` не прошёл проверку
  | "forbidden" // вошёл не админ
  | "validation" // вместе с `fieldErrors`
  | "conflict" // строку уже изменил другой админ
  | "not_found"
  | "lead_already_linked"
  | "lead_not_question"
  | "tariff_invalid"
  | "invite_unavailable" // контакт подключён или заблокирован, клиент не активен
  | "invite_no_chat" // бот не может написать админу в личку
  | "invite_not_configured" // нет TELEGRAM_CLIENT_BOT_USERNAME
  | "server_error";

export type ClientFieldErrorCode = "required" | "invalid" | "too_long";

/** Ключ — путь к полю через точку: `client.ico`, `contacts.0.phone`, `option.prices.express`. */
export type ClientFieldErrors = Record<string, ClientFieldErrorCode>;
