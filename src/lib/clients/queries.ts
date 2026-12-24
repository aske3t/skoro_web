import type { AdminClient } from "../supabase/admin.ts";
import type { QuestionLead } from "../leads/question-leads.ts";
import { pointRolesOf } from "../options/points.ts";
import { locationRefs } from "./location.ts";
import type { ServiceRow } from "./service.ts";
import { describeTariff } from "./tariff-view.ts";
import type {
  ClientCardData,
  ClientListItem,
  LeadDraft,
  LeadView,
  LocationEditView,
  LocationView,
  ServiceLocationView,
  SlotView,
} from "./view.ts";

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

/** Роли точек в услуге — названиями; неизвестные точки не показываются. */
function pointsOf(defaults: unknown, locations: readonly { id: string; name: string }[]) {
  const roles = pointRolesOf(defaults);
  if (!roles) return null;
  const names = (ids: string[]) =>
    ids.flatMap((id) => locations.find((location) => location.id === id)?.name ?? []);
  return { pickup: names(roles.pickup), delivery: names(roles.delivery) };
}

/** Пункт приёма «Куда» по умолчанию (услуга «Забор»). Чужие и битые значения не показываются. */
function deliveryOf(defaults: unknown, locations: readonly { id: string; name: string }[]): string | null {
  if (!defaults || typeof defaults !== "object") return null;
  const { deliveryLocationId } = defaults as Record<string, unknown>;
  return locations.find((location) => location.id === deliveryLocationId)?.name ?? null;
}

/** Точка забора по умолчанию: точка клиента или адрес. Чужие и битые значения не показываются. */
function pickupOf(defaults: unknown, locations: readonly { id: string; name: string }[]): string | null {
  if (!defaults || typeof defaults !== "object") return null;
  const { pickupLocationId, pickupAddress } = defaults as Record<string, unknown>;
  if (pickupLocationId) return locations.find((location) => location.id === pickupLocationId)?.name ?? null;
  return typeof pickupAddress === "string" ? pickupAddress : null;
}

/** Срок приглашения для карточки — только у неподключённого контакта и пока оно не истекло. */
function activeInvite(telegramUserId: number | null, expiresAt: string | null, now: Date): string | null {
  if (telegramUserId !== null || expiresAt === null) return null;
  return new Date(expiresAt).getTime() > now.getTime() ? expiresAt : null;
}

const LOCATION_COLUMNS = "id, name, address, contact_name, contact_phone, note, active, is_pickup, is_dropoff, updated_at";

type LocationRow = {
  id: string;
  name: string;
  address: string;
  contact_name: string | null;
  contact_phone: string | null;
  note: string | null;
  active: boolean;
  is_pickup: boolean;
  is_dropoff: boolean;
  updated_at: string;
};

const toLocationView = (location: LocationRow): LocationView => ({
  id: location.id,
  name: location.name,
  address: location.address,
  contactName: location.contact_name,
  contactPhone: location.contact_phone,
  note: location.note,
  active: location.active,
  isPickup: location.is_pickup,
  isDropoff: location.is_dropoff,
  updatedAt: location.updated_at,
});

export async function loadClientCard(db: AdminClient, clientId: string, now = new Date()): Promise<ClientCardData | null> {
  const [client, slots] = await Promise.all([
    db
      .from("clients")
      .select(
        "id, name, type, ico, email, phone, default_payment_method, status, " +
          "client_contacts(id, name, phone, email, status, telegram_user_id, invite_expires_at), " +
          `client_locations(${LOCATION_COLUMNS}), ` +
          "client_options(id, custom_name, active, tariff_kind, tariff_params, form_defaults, updated_at, service_options(name))",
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
    contacts: row.client_contacts.map(({ telegram_user_id, invite_expires_at, ...contact }) => ({
      ...contact,
      telegramLinked: telegram_user_id !== null,
      inviteExpiresAt: activeInvite(telegram_user_id, invite_expires_at, now),
    })),
    locations: row.client_locations.map(toLocationView),
    options: row.client_options.map((option) => ({
      id: option.id,
      name: option.custom_name ?? option.service_options.name,
      active: option.active,
      tariff: describeTariff(option.tariff_kind, option.tariff_params, slots.data, row.client_locations),
      pickup: pickupOf(option.form_defaults, row.client_locations),
      delivery: deliveryOf(option.form_defaults, row.client_locations),
      points: pointsOf(option.form_defaults, row.client_locations),
      updatedAt: option.updated_at,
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
    invite_expires_at: string | null;
  }[];
  client_locations: LocationRow[];
  client_options: {
    id: string;
    custom_name: string | null;
    active: boolean;
    tariff_kind: string;
    tariff_params: unknown;
    form_defaults: unknown;
    updated_at: string;
    service_options: { name: string };
  }[];
};

type LocationEditRow = LocationRow & {
  clients: {
    name: string;
    client_options: { custom_name: string | null; tariff_params: unknown; form_defaults: unknown; service_options: { name: string } }[];
  };
};

/** Точка для правки и услуги клиента, где её тип что-то значит; `null` — у клиента такой точки нет. */
export async function loadLocationEdit(
  db: AdminClient,
  clientId: string,
  locationId: string,
): Promise<LocationEditView | null> {
  const { data, error } = await db
    .from("client_locations")
    .select(`${LOCATION_COLUMNS}, clients(name, client_options(custom_name, tariff_params, form_defaults, service_options(name)))`)
    .eq("id", locationId)
    .eq("client_id", clientId)
    .returns<LocationEditRow[]>()
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { clients, ...location } = data;
  const options = clients.client_options.map((option) => ({
    name: option.custom_name ?? option.service_options.name,
    tariffParams: option.tariff_params,
    formDefaults: option.form_defaults,
  }));
  return { clientName: clients.name, location: toLocationView(location), refs: locationRefs(options, locationId) };
}

type ServiceOptionRow = {
  id: string;
  custom_name: string | null;
  active: boolean;
  updated_at: string;
  tariff_kind: string;
  tariff_params: unknown;
  form_defaults: unknown;
  service_options: { name: string; form_kind: string };
  clients: { name: string };
};

/**
 * Услуга клиента для правки и все его точки — отключённые тоже: их роли и цены в услуге остаются
 * до включения. `null` — у клиента такой услуги нет.
 */
export async function loadServiceRow(db: AdminClient, clientId: string, optionId: string): Promise<ServiceRow | null> {
  const [option, locations] = await Promise.all([
    db
      .from("client_options")
      .select(
        "id, custom_name, active, updated_at, tariff_kind, tariff_params, form_defaults, service_options(name, form_kind), clients(name)",
      )
      .eq("id", optionId)
      .eq("client_id", clientId)
      .returns<ServiceOptionRow[]>()
      .maybeSingle(),
    db
      .from("client_locations")
      .select("id, name, is_pickup, is_dropoff, active")
      .eq("client_id", clientId)
      .order("created_at"),
  ]);
  if (option.error) throw option.error;
  if (locations.error) throw locations.error;
  if (!option.data) return null;
  const row = option.data;
  return {
    id: row.id,
    name: row.custom_name ?? row.service_options.name,
    catalogName: row.service_options.name,
    formKind: row.service_options.form_kind,
    active: row.active,
    updatedAt: row.updated_at,
    tariffKind: row.tariff_kind,
    tariffParams: row.tariff_params,
    formDefaults: row.form_defaults,
    clientName: row.clients.name,
    locations: locations.data.map((location) => ({
      id: location.id,
      name: location.name,
      isPickup: location.is_pickup,
      isDropoff: location.is_dropoff,
      active: location.active,
    })),
  };
}

/** Имя клиента для «➕ Точка»; `null` — клиента нет. */
export async function loadClientName(db: AdminClient, clientId: string): Promise<string | null> {
  const { data, error } = await db.from("clients").select("name").eq("id", clientId).maybeSingle();
  if (error) throw error;
  return data?.name ?? null;
}

/** Слоты из БД: поля цен формы и проверка тарифа. Без них тариф не заполнить. */
export type ServiceStart = { clientName: string; locations: ServiceLocationView[] };

/** Для «➕ Услуга»: имя клиента и его включённые точки; `null` — клиента нет. */
export async function loadServiceStart(db: AdminClient, clientId: string): Promise<ServiceStart | null> {
  const { data, error } = await db
    .from("clients")
    .select("name, client_locations(id, name, is_pickup, is_dropoff, active)")
    .eq("id", clientId)
    .order("created_at", { referencedTable: "client_locations" })
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    clientName: data.name,
    // Отключённая точка в форме заказа не появится — и в «по умолчанию» её не выбрать.
    locations: data.client_locations
      .filter((location) => location.active)
      .map((location) => ({ id: location.id, name: location.name, isPickup: location.is_pickup, isDropoff: location.is_dropoff })),
  };
}

export async function loadSlots(db: AdminClient): Promise<SlotView[]> {
  const { data, error } = await db.from("delivery_slots").select("slug, label, base_price").order("display_order");
  if (error) throw error;
  return data.map((slot) => ({ slug: slot.slug, label: slot.label, basePrice: slot.base_price }));
}

const fullName = (lead: { first_name: string | null; last_name: string | null }) =>
  [lead.first_name, lead.last_name].filter(Boolean).join(" ");

export type LeadStart =
  | { ok: true; clientId: string }
  | { ok: true; clientId: null; lead: LeadDraft }
  | { ok: false; code: "not_found" | "lead_not_question" };

/** Заявка из «Сделать клиентом»: данные для формы или клиент, который из неё уже создан. */
export async function loadLeadStart(db: AdminClient, leadId: string): Promise<LeadStart> {
  const { data, error } = await db
    .from("leads")
    .select("id, number, kind, client_id, first_name, last_name, email, phone, message")
    .eq("id", leadId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return { ok: false, code: "not_found" };
  if (data.kind !== "question") return { ok: false, code: "lead_not_question" };
  if (data.client_id) return { ok: true, clientId: data.client_id };
  const { id, number, email, phone, message } = data;
  return { ok: true, clientId: null, lead: { id, number, name: fullName(data), email, phone, message } };
}

/** В браузер уходит только то, что видно в списке: без UTM, места карточки и Telegram id. */
export function toLeadView(lead: QuestionLead): LeadView {
  return {
    id: lead.id,
    number: lead.number,
    createdAt: lead.created_at,
    status: lead.status,
    name: fullName(lead) || null,
    phone: lead.phone,
    email: lead.email,
    message: lead.message,
    client: lead.client_id ? { id: lead.client_id, name: lead.clients?.name ?? "" } : null,
    handledBy: lead.handled_by_name,
    handledAt: lead.handled_at,
    note: lead.admin_note,
    declineReason: lead.decline_reason,
  };
}
