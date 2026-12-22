// Выдуманные данные для проверок миграций. Репозиторий публичный: настоящих клиентов,
// телефонов и адресов здесь нет и не будет.
import { randomUUID } from "node:crypto";
import { scalar, type Db } from "./db";

export const ADMIN_TG_ID = 100_000_001;

export const uuid = (): string => randomUUID();

export type LocationInput = {
  id: string;
  name: string;
  address: string;
  is_pickup?: boolean;
  is_dropoff?: boolean;
  [key: string]: unknown;
};

export function location(overrides: Partial<LocationInput> = {}): LocationInput {
  return { id: uuid(), name: "Тестовый склад", address: "Testovací 1, Brno", ...overrides };
}

/** Аргумент admin_create_client в формате, который собирает lib/clients. */
export function clientPayload(overrides: Record<string, unknown> = {}) {
  return {
    client: {
      id: uuid(),
      type: "company",
      name: "Тестовая компания s.r.o.",
      ico: "12345678",
      email: "client@example.com",
      phone: "+420700000001",
      default_payment_method: "invoice",
    },
    contacts: [
      { name: "Контакт Первый", phone: "+420700000002", email: "first@example.com" },
      { name: "Контакт Второй", phone: null, email: null },
    ],
    locations: [location()],
    option: {
      slug: "city_delivery",
      tariff_kind: "flat",
      tariff_params: { price: 150 },
      form_defaults: {},
    },
    lead_id: null,
    created_by_tg_id: ADMIN_TG_ID,
    created_by_name: "Тестовый админ",
    ...overrides,
  };
}

export async function createClient(db: Db, payload: Record<string, unknown>): Promise<string> {
  return scalar<string>(db, "select public.admin_create_client($1::jsonb)", [JSON.stringify(payload)]);
}

/** Аргумент admin_add_client_service. */
export function servicePayload(clientId: string, overrides: Record<string, unknown> = {}) {
  return {
    client_id: clientId,
    service: { id: uuid(), name: "Забор", form_kind: "city_delivery" },
    option: { tariff_kind: "flat", tariff_params: { price: 90 }, form_defaults: {} },
    created_by_tg_id: ADMIN_TG_ID,
    ...overrides,
  };
}

export async function addService(db: Db, payload: Record<string, unknown>): Promise<string> {
  return scalar<string>(db, "select public.admin_add_client_service($1::jsonb)", [JSON.stringify(payload)]);
}

/** Заявка с сайта; пишет сервер (service_role), здесь — postgres. */
export async function insertLead(
  db: Db,
  kind: "question" | "delivery",
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const row: Record<string, unknown> = {
    kind,
    first_name: "Тест",
    email: "lead@example.com",
    message: kind === "question" ? "Тестовый вопрос" : null,
    ...overrides,
  };
  const columns = Object.keys(row);
  const placeholders = columns.map((_, i) => `$${i + 1}`);
  return scalar<string>(
    db,
    `insert into public.leads (${columns.join(", ")}) values (${placeholders.join(", ")}) returning id`,
    Object.values(row),
  );
}
