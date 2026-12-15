import type { AdminClient } from "../supabase/admin.ts";
import { describeTariff } from "./tariff-view.ts";
import type { ClientCardData, ClientListItem } from "./view.ts";

// Чтение для админки. Вызывается только из withAdmin. Колонки перечислены явно: хэши приглашений
// и Telegram id в ответы страницам не попадают.

export async function listClients(db: AdminClient): Promise<ClientListItem[]> {
  const { data, error } = await db
    .from("clients")
    .select("id, name, type, ico, status, client_contacts(id)")
    .order("name");
  if (error) throw error;
  return data.map(({ client_contacts, ...client }) => ({ ...client, contacts: client_contacts.length }));
}

/** Точка забора по умолчанию: точка клиента или адрес. Чужие и битые значения не показываются. */
function pickupOf(defaults: unknown, locations: readonly { id: string; name: string }[]): string | null {
  if (!defaults || typeof defaults !== "object") return null;
  const { pickupLocationId, pickupAddress } = defaults as Record<string, unknown>;
  if (pickupLocationId) return locations.find((location) => location.id === pickupLocationId)?.name ?? null;
  return typeof pickupAddress === "string" ? pickupAddress : null;
}

export async function loadClientCard(db: AdminClient, clientId: string): Promise<ClientCardData | null> {
  const [client, slots] = await Promise.all([
    db
      .from("clients")
      .select(
        "id, name, type, ico, email, phone, default_payment_method, status, " +
          "client_contacts(id, name, phone, email, status, telegram_user_id), " +
          "client_locations(id, name, address, contact_name, contact_phone, active), " +
          "client_options(id, custom_name, active, tariff_kind, tariff_params, form_defaults, service_options(name))",
      )
      .eq("id", clientId)
      .order("created_at", { referencedTable: "client_contacts" })
      .order("created_at", { referencedTable: "client_locations" })
      .order("display_order", { referencedTable: "client_options" })
      .returns<ClientRow[]>()
      .maybeSingle(),
    db.from("delivery_slots").select("slug, label, base_price").order("display_order"),
  ]);
  if (client.error) throw client.error;
  if (slots.error) throw slots.error;
  if (!client.data) return null;

  const row = client.data;
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    ico: row.ico,
    email: row.email,
    phone: row.phone,
    paymentMethod: row.default_payment_method,
    status: row.status,
    contacts: row.client_contacts.map(({ telegram_user_id, ...contact }) => ({
      ...contact,
      telegramLinked: telegram_user_id !== null,
    })),
    locations: row.client_locations.map((location) => ({
      id: location.id,
      name: location.name,
      address: location.address,
      contactName: location.contact_name,
      contactPhone: location.contact_phone,
      active: location.active,
    })),
    options: row.client_options.map((option) => ({
      id: option.id,
      name: option.custom_name ?? option.service_options.name,
      active: option.active,
      tariff: describeTariff(option.tariff_kind, option.tariff_params, slots.data, row.client_locations),
      pickup: pickupOf(option.form_defaults, row.client_locations),
    })),
  };
}

type ClientRow = {
  id: string;
  name: string;
  type: string;
  ico: string | null;
  email: string | null;
  phone: string | null;
  default_payment_method: string;
  status: string;
  client_contacts: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    status: string;
    telegram_user_id: number | null;
  }[];
  client_locations: {
    id: string;
    name: string;
    address: string;
    contact_name: string | null;
    contact_phone: string | null;
    active: boolean;
  }[];
  client_options: {
    id: string;
    custom_name: string | null;
    active: boolean;
    tariff_kind: string;
    tariff_params: unknown;
    form_defaults: unknown;
    service_options: { name: string };
  }[];
};

export type LeadStart =
  | { ok: true; clientId: string | null }
  | { ok: false; code: "not_found" | "lead_not_question" };

/** Заявка из ссылки «Сделать клиентом»: можно завести клиента или он уже есть. */
export async function checkLeadStart(db: AdminClient, leadId: string): Promise<LeadStart> {
  const { data, error } = await db.from("leads").select("kind, client_id").eq("id", leadId).maybeSingle();
  if (error) throw error;
  if (!data) return { ok: false, code: "not_found" };
  if (data.kind !== "question") return { ok: false, code: "lead_not_question" };
  return { ok: true, clientId: data.client_id };
}
