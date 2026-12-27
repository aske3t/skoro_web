"use server";

import { after } from "next/server";
import type { AdminClient } from "../supabase/admin.ts";
import { checkIco, type IcoCheckResult } from "../leads/ico-check.ts";
import { listQuestionLeads, loadQuestionLead, saveQuestionNote, setQuestionStage, type StageResult } from "../leads/question-leads.ts";
import { isLeadNoteField, isManualStage, LEAD_NOTE_MAX, type LeadNoteField, type ManualStage } from "../leads/stages.ts";
import { announceNewClient, refreshLead } from "./announce.ts";
import type { ClientFieldErrorCode, ClientFieldErrors } from "./constants.ts";
import { buildCreatePayload, createErrorCode, parseNewClient, type NewClient } from "./create.ts";
import { sendContactInvite } from "./invite.ts";
import {
  buildNewLocationRow,
  buildUpdateLocationPayload,
  isLoadTime,
  locationErrorCode,
  parseLocationEdit,
  parseNewLocation,
} from "./location.ts";
import {
  listClients,
  loadClientCard,
  loadClientName,
  loadLeadStart,
  loadLocationEdit,
  loadServiceRow,
  loadServiceStart,
  loadSlots,
  toLeadView,
} from "./queries.ts";
import {
  buildServicePayload,
  buildServiceUpdate,
  hasOwnRoles,
  parseNewService,
  parseServiceEdit,
  serviceEditView,
  serviceErrorCode,
} from "./service.ts";
import { isUuid, parseLeadStart, parseOrderStart } from "./start-param.ts";
import type {
  ClientCardData,
  ClientListItem,
  LeadDraft,
  LeadView,
  LocationEditView,
  ServiceEditView,
  ServiceLocationView,
  SlotView,
} from "./view.ts";
import { withAdmin, type AdminError } from "./with-admin.ts";

// Server Actions админки клиентов (ADR-0007 §2). Каждый доступен любому запросу из интернета,
// поэтому каждый — целиком внутри withAdmin. Тест перебирает все экспорты этого файла.

export type OpenAdminState =
  | { status: "ok"; to: "clients" }
  | { status: "ok"; to: "lead"; leadId: string }
  | { status: "ok"; to: "order"; orderId: string }
  | AdminError;

/**
 * Точка входа: список клиентов или, по кнопке «Открыть заявку» в группе, — карточка заявки,
 * по «Открыть заказ» в чате админов — заказ (ADR-0008 §6). Есть ли такая запись, проверит её страница.
 */
export async function openAdmin(initData: string): Promise<OpenAdminState> {
  return withAdmin<Exclude<OpenAdminState, AdminError>>(initData, "open admin", async (_db, admin) => {
    const leadId = parseLeadStart(admin.startParam);
    if (leadId) return { status: "ok", to: "lead", leadId };
    const orderId = parseOrderStart(admin.startParam);
    return orderId ? { status: "ok", to: "order", orderId } : { status: "ok", to: "clients" };
  });
}

export type ClientListState = { status: "ok"; clients: ClientListItem[] } | AdminError;

export async function loadClients(initData: string): Promise<ClientListState> {
  return withAdmin(initData, "load clients", async (db) => ({ status: "ok", clients: await listClients(db) }));
}

export type ClientCardState = { status: "ok"; client: ClientCardData } | AdminError;

export async function loadClient(initData: string, clientId: string): Promise<ClientCardState> {
  return withAdmin<Exclude<ClientCardState, AdminError>>(initData, "load client", async (db) => {
    const client = isUuid(clientId) ? await loadClientCard(db, clientId) : null;
    return client ? { status: "ok", client } : { status: "error", code: "not_found" };
  });
}

export type InviteContactState = { status: "ok"; expiresAt: string } | AdminError;

const INVITE_ERROR = {
  not_configured: "invite_not_configured",
  unavailable: "invite_unavailable",
  no_chat: "invite_no_chat",
} as const;

/** «Пригласить» в карточке: ссылка приходит админу в личку служебного бота, как у `/invite`. */
export async function inviteContact(initData: string, contactId: string): Promise<InviteContactState> {
  return withAdmin<Exclude<InviteContactState, AdminError>>(initData, "invite contact", async (db, admin) => {
    if (!isUuid(contactId)) return { status: "error", code: "not_found" };
    const result = await sendContactInvite(db, admin.telegramId, contactId, new Date());
    return result.status === "sent"
      ? { status: "ok", expiresAt: result.expiresAt }
      : { status: "error", code: INVITE_ERROR[result.status] };
  });
}

export type NewClientFormState =
  | { status: "ok"; to: "form"; slots: SlotView[]; lead: LeadDraft | null }
  | { status: "ok"; to: "client"; clientId: string }
  | AdminError;

/** Что нужно форме нового клиента. `leadId` пуст, если клиента заводят с нуля. */
export async function loadNewClientForm(initData: string, leadId: string): Promise<NewClientFormState> {
  return withAdmin<Exclude<NewClientFormState, AdminError>>(initData, "load new client form", async (db) => {
    if (!leadId) return { status: "ok", to: "form", slots: await loadSlots(db), lead: null };
    if (!isUuid(leadId)) return { status: "error", code: "not_found" };

    const lead = await loadLeadStart(db, leadId);
    if (!lead.ok) return { status: "error", code: lead.code };
    if (lead.clientId !== null) return { status: "ok", to: "client", clientId: lead.clientId };
    return { status: "ok", to: "form", slots: await loadSlots(db), lead: lead.lead };
  });
}

export type FindCompanyState = { status: "ok"; result: IcoCheckResult } | AdminError;

/** «Заполнить по IČO»: та же проверка в ARES, что у формы заявки. Её сбой не мешает ввести название руками. */
export async function findCompany(initData: string, ico: string): Promise<FindCompanyState> {
  return withAdmin(initData, "find company", async () => ({ status: "ok", result: await checkIco(ico) }));
}

/** `clientId` — вместе с `lead_already_linked`: клиент, которого из этой заявки уже создали. */
export type NewClientError = AdminError & { fieldErrors?: ClientFieldErrors; clientId?: string };

async function parseForm(db: AdminClient, raw: unknown) {
  const slots = await loadSlots(db);
  return parseNewClient(raw, slots.map((slot) => slot.slug));
}

export type CheckNewClientState = { status: "ok"; client: NewClient } | NewClientError;

/** Проверка перед сводкой: ошибки полей или данные в том виде, в каком они сохранятся. */
export async function checkNewClient(initData: string, raw: unknown): Promise<CheckNewClientState> {
  return withAdmin<{ status: "ok"; client: NewClient }, NewClientError>(initData, "check new client", async (db) => {
    const parsed = await parseForm(db, raw);
    return parsed.ok
      ? { status: "ok", client: parsed.data }
      : { status: "error", code: "validation", fieldErrors: parsed.fieldErrors };
  });
}

export type CreateClientState = { status: "ok"; clientId: string } | NewClientError;

export async function createClient(initData: string, raw: unknown): Promise<CreateClientState> {
  return withAdmin<{ status: "ok"; clientId: string }, NewClientError>(initData, "create client", async (db, admin) => {
    const parsed = await parseForm(db, raw);
    if (!parsed.ok) return { status: "error", code: "validation", fieldErrors: parsed.fieldErrors };
    const { data } = parsed;

    // Повтор той же формы (двойное нажатие, потерянный ответ): клиент уже есть, второго сообщения
    // в чат не нужно. Одновременный повтор отсекает сама функция БД — по тому же `id`.
    const existing = await db.from("clients").select("id").eq("id", data.id).maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data) return { status: "ok", clientId: data.id };

    const created = await db.rpc("admin_create_client", { p: buildCreatePayload(data, admin) });
    if (created.error) {
      const code = createErrorCode(created.error);
      if (code === "server_error") throw created.error;
      if (code !== "lead_already_linked" || !data.leadId) return { status: "error", code };
      const lead = await loadLeadStart(db, data.leadId);
      return { status: "error", code, clientId: (lead.ok && lead.clientId) || undefined };
    }

    after(() =>
      announceNewClient(db, {
        name: data.client.name,
        contacts: data.contacts.length,
        locations: data.locations.length,
        adminName: admin.name,
        leadId: data.leadId,
      }),
    );
    return { status: "ok", clientId: data.id };
  });
}

export type NewServiceFormState =
  | { status: "ok"; clientName: string; slots: SlotView[]; locations: ServiceLocationView[] }
  | AdminError;

/** Что нужно форме «➕ Услуга» (ADR-0008 §8). */
export async function loadNewServiceForm(initData: string, clientId: string): Promise<NewServiceFormState> {
  return withAdmin<Exclude<NewServiceFormState, AdminError>>(initData, "load new service form", async (db) => {
    const start = isUuid(clientId) ? await loadServiceStart(db, clientId) : null;
    if (!start) return { status: "error", code: "not_found" };
    return { status: "ok", clientName: start.clientName, slots: await loadSlots(db), locations: start.locations };
  });
}

export type AddServiceState = { status: "ok" } | (AdminError & { fieldErrors?: ClientFieldErrors });

/**
 * Услуга клиента — уникальная опция со своим названием и тарифом, атомарно функцией БД.
 * Повтор той же формы (тот же `id`) функция узнаёт сама и второй услуги не создаёт.
 */
export async function addClientService(initData: string, clientId: string, raw: unknown): Promise<AddServiceState> {
  return withAdmin<{ status: "ok" }, Exclude<AddServiceState, { status: "ok" }>>(
    initData,
    "add client service",
    async (db, admin) => {
      const start = isUuid(clientId) ? await loadServiceStart(db, clientId) : null;
      if (!start) return { status: "error", code: "not_found" };

      const slots = await loadSlots(db);
      const parsed = parseNewService(raw, slots.map((slot) => slot.slug), start.locations);
      if (!parsed.ok) return { status: "error", code: "validation", fieldErrors: parsed.fieldErrors };

      const added = await db.rpc("admin_add_client_service", { p: buildServicePayload(clientId, parsed.data, admin) });
      if (added.error) {
        const code = serviceErrorCode(added.error);
        if (code === "server_error") throw added.error;
        return { status: "error", code };
      }
      return { status: "ok" };
    },
  );
}

export type NewLocationFormState = { status: "ok"; clientName: string } | AdminError;

/** Что нужно форме «➕ Точка». */
export async function loadNewLocationForm(initData: string, clientId: string): Promise<NewLocationFormState> {
  return withAdmin<Exclude<NewLocationFormState, AdminError>>(initData, "load new location form", async (db) => {
    const clientName = isUuid(clientId) ? await loadClientName(db, clientId) : null;
    return clientName === null ? { status: "error", code: "not_found" } : { status: "ok", clientName };
  });
}

/** Ответ записи точки. Ошибки полей — по ключам формы точки: `name`, `kind`, `contactPhone`. */
export type LocationSaveState = { status: "ok" } | (AdminError & { fieldErrors?: ClientFieldErrors });

type LocationSaveError = Exclude<LocationSaveState, { status: "ok" }>;

/**
 * «➕ Точка» — один `insert`. `id` выдаёт форма: повтор (двойное нажатие, потерянный ответ) упирается
 * в первичный ключ, и это успех — точка уже есть.
 */
export async function addLocation(initData: string, clientId: string, raw: unknown): Promise<LocationSaveState> {
  return withAdmin<{ status: "ok" }, LocationSaveError>(initData, "add location", async (db, admin) => {
    if (!isUuid(clientId)) return { status: "error", code: "not_found" };
    const parsed = parseNewLocation(raw);
    if (!parsed.ok) return { status: "error", code: "validation", fieldErrors: parsed.fieldErrors };

    const { error } = await db.from("client_locations").insert(buildNewLocationRow(clientId, parsed.data, admin));
    if (!error || error.code === "23505") return { status: "ok" };
    if (error.code === "23503") return { status: "error", code: "not_found" };
    throw error;
  });
}

export type LocationFormState = ({ status: "ok" } & LocationEditView) | AdminError;

export async function loadLocationForm(initData: string, clientId: string, locationId: string): Promise<LocationFormState> {
  return withAdmin<Exclude<LocationFormState, AdminError>>(initData, "load location", async (db) => {
    const view = isUuid(clientId) && isUuid(locationId) ? await loadLocationEdit(db, clientId, locationId) : null;
    return view ? { status: "ok", ...view } : { status: "error", code: "not_found" };
  });
}

/**
 * Правка точки, тип включительно (P-56). Функцией БД: снятый флажок убирает в той же транзакции
 * свою цену точки и «по умолчанию» из услуг без своих ролей точек. Чужая правка после загрузки
 * формы — `conflict`.
 */
export async function updateLocation(
  initData: string,
  clientId: string,
  locationId: string,
  raw: unknown,
): Promise<LocationSaveState> {
  return withAdmin<{ status: "ok" }, LocationSaveError>(initData, "update location", async (db, admin) => {
    if (!isUuid(clientId) || !isUuid(locationId)) return { status: "error", code: "not_found" };
    const parsed = parseLocationEdit(raw);
    if (!parsed.ok) {
      return parsed.code === "validation"
        ? { status: "error", code: "validation", fieldErrors: parsed.fieldErrors }
        : { status: "error", code: parsed.code };
    }

    const payload = buildUpdateLocationPayload(clientId, locationId, parsed.updatedAt, parsed.data, admin);
    const { error } = await db.rpc("admin_update_location", { p: payload });
    if (!error) return { status: "ok" };
    const code = locationErrorCode(error);
    if (code === "server_error") throw error;
    return { status: "error", code };
  });
}

export type ActiveState = { status: "ok"; active: boolean; updatedAt: string } | AdminError;

/**
 * «Отключить / Включить» — один `update` с проверкой `updated_at` (ADR-0007 §3): ноль строк —
 * строку изменил другой админ или её нет.
 */
async function switchActive(
  db: AdminClient,
  table: "client_locations" | "client_options",
  ids: { clientId: string; id: string },
  active: boolean,
  updatedAt: string,
  admin: { telegramId: number },
): Promise<ActiveState> {
  if (!isUuid(ids.clientId) || !isUuid(ids.id)) return { status: "error", code: "not_found" };
  if (typeof active !== "boolean") return { status: "error", code: "validation" };
  if (!isLoadTime(updatedAt)) return { status: "error", code: "conflict" };

  const updated = await db
    .from(table)
    .update({ active, updated_at: new Date().toISOString(), updated_by_tg_id: admin.telegramId })
    .eq("id", ids.id)
    .eq("client_id", ids.clientId)
    .eq("updated_at", updatedAt)
    .select("updated_at");
  if (updated.error) throw updated.error;
  const [row] = updated.data;
  if (row) return { status: "ok", active, updatedAt: row.updated_at };

  const existing = await db.from(table).select("id").eq("id", ids.id).eq("client_id", ids.clientId).maybeSingle();
  if (existing.error) throw existing.error;
  return { status: "error", code: existing.data ? "conflict" : "not_found" };
}

/**
 * Точка: отключённую форма заказа не показывает, а заказ с ней отклоняется (`loadClientLocations`).
 * Цены точки в тарифе остаются: включённая точка вернётся с ними.
 */
export async function setLocationActive(
  initData: string,
  clientId: string,
  locationId: string,
  active: boolean,
  updatedAt: string,
): Promise<ActiveState> {
  return withAdmin<Exclude<ActiveState, AdminError>>(initData, "set location active", (db, admin) =>
    switchActive(db, "client_locations", { clientId, id: locationId }, active, updatedAt, admin),
  );
}

export type ServiceFormState = ({ status: "ok" } & ServiceEditView) | AdminError;

/** Правка услуги: как сейчас в базе, со слотами и всеми точками клиента. */
export async function loadServiceForm(initData: string, clientId: string, optionId: string): Promise<ServiceFormState> {
  return withAdmin<Exclude<ServiceFormState, AdminError>>(initData, "load service", async (db) => {
    if (!isUuid(clientId) || !isUuid(optionId)) return { status: "error", code: "not_found" };
    const [row, slots] = await Promise.all([loadServiceRow(db, clientId, optionId), loadSlots(db)]);
    return row ? { status: "ok", ...serviceEditView(row, slots) } : { status: "error", code: "not_found" };
  });
}

/**
 * Правка услуги: название, роли точек (только у услуги со своими ролями, P-59), тариф и выкуп.
 * Один `update` строки `client_options` с проверкой `updated_at`. Новые цены — со следующего
 * заказа: прошлые заказы хранят свою цену.
 */
export async function updateClientService(
  initData: string,
  clientId: string,
  optionId: string,
  raw: unknown,
): Promise<AddServiceState> {
  return withAdmin<{ status: "ok" }, Exclude<AddServiceState, { status: "ok" }>>(
    initData,
    "update client service",
    async (db, admin) => {
      if (!isUuid(clientId) || !isUuid(optionId)) return { status: "error", code: "not_found" };
      const [row, slots] = await Promise.all([loadServiceRow(db, clientId, optionId), loadSlots(db)]);
      if (!row) return { status: "error", code: "not_found" };

      const parsed = parseServiceEdit(
        raw,
        slots.map((slot) => slot.slug),
        row.locations,
        hasOwnRoles(row.formDefaults),
        row.formKind,
      );
      if (!parsed.ok) {
        return parsed.code === "validation"
          ? { status: "error", code: "validation", fieldErrors: parsed.fieldErrors }
          : { status: "error", code: "conflict" };
      }
      // Роли и тариф проверены по строке, прочитанной сейчас; другая — правка другого админа.
      if (parsed.updatedAt !== row.updatedAt) return { status: "error", code: "conflict" };

      const updated = await db
        .from("client_options")
        .update({ ...buildServiceUpdate(parsed.data, row, admin), updated_at: new Date().toISOString() })
        .eq("id", optionId)
        .eq("client_id", clientId)
        .eq("updated_at", parsed.updatedAt)
        .select("id");
      if (updated.error) throw updated.error;
      return updated.data.length > 0 ? { status: "ok" } : { status: "error", code: "conflict" };
    },
  );
}

/** Услуга: отключённой нет в «Новый заказ», заказ из открытой формы отклоняется (`loadClientOption`). */
export async function setServiceActive(
  initData: string,
  clientId: string,
  optionId: string,
  active: boolean,
  updatedAt: string,
): Promise<ActiveState> {
  return withAdmin<Exclude<ActiveState, AdminError>>(initData, "set service active", (db, admin) =>
    switchActive(db, "client_options", { clientId, id: optionId }, active, updatedAt, admin),
  );
}

export type LeadListState = { status: "ok"; leads: LeadView[] } | AdminError;

/** Вопросы с сайта со статусами (P-55). */
export async function loadLeads(initData: string): Promise<LeadListState> {
  return withAdmin(initData, "load leads", async (db) => ({
    status: "ok",
    leads: (await listQuestionLeads(db)).map(toLeadView),
  }));
}

export type LeadState = { status: "ok"; lead: LeadView } | AdminError;

/** Карточка одной заявки: сюда ведёт кнопка «Открыть заявку» в группе. */
export async function loadLead(initData: string, leadId: string): Promise<LeadState> {
  return withAdmin<Exclude<LeadState, AdminError>>(initData, "load lead", async (db) => {
    const lead = isUuid(leadId) ? await loadQuestionLead(db, leadId) : null;
    return lead ? { status: "ok", lead: toLeadView(lead) } : { status: "error", code: "not_found" };
  });
}

/**
 * `changed: false` — статус уже сменил другой админ, ничего не записано; в `lead` то, что сейчас в БД.
 * Ошибки полей — по ключу `note` или `reason`.
 */
export type LeadChangeState =
  | { status: "ok"; lead: LeadView; changed: boolean }
  | (AdminError & { fieldErrors?: ClientFieldErrors });

type NoteText = { ok: true; text: string | null } | { ok: false; code: ClientFieldErrorCode };

/** Пустой текст — `null`. Причину отказа пустой не сохранить. */
function parseNote(raw: unknown, required: boolean): NoteText {
  if (raw !== undefined && raw !== null && typeof raw !== "string") return { ok: false, code: "invalid" };
  const text = (raw ?? "").trim();
  if (!text) return required ? { ok: false, code: "required" } : { ok: true, text: null };
  return text.length > LEAD_NOTE_MAX ? { ok: false, code: "too_long" } : { ok: true, text };
}

function changeResult(result: StageResult): LeadChangeState {
  if (result.code === "not_found") return { status: "error", code: "not_found" };
  return { status: "ok", lead: toLeadView(result.lead), changed: result.code === "ok" };
}

/** «В решении» или «Отказался». Отказ — только с причиной (`reason`). */
export async function setLeadStage(
  initData: string,
  leadId: string,
  stage: ManualStage,
  reason?: string,
): Promise<LeadChangeState> {
  return withAdmin<{ status: "ok"; lead: LeadView; changed: boolean }, Exclude<LeadChangeState, { status: "ok" }>>(
    initData,
    "set lead stage",
    async (db, admin) => {
      if (!isUuid(leadId)) return { status: "error", code: "not_found" };
      if (!isManualStage(stage)) return { status: "error", code: "validation" };
      const note = stage === "declined" ? parseNote(reason, true) : ({ ok: true, text: null } as const);
      if (!note.ok) return { status: "error", code: "validation", fieldErrors: { reason: note.code } };

      const result = await setQuestionStage(db, leadId, stage, { id: admin.telegramId, name: admin.name }, note.text);
      // Статус виден в карточке в группе. Заметок там нет, поэтому после них карточку не трогаем.
      if (result.code === "ok") after(() => refreshLead(db, leadId));
      return changeResult(result);
    },
  );
}

/** Заметка «в решении» (`note`) или причина отказа (`reason`). */
export async function saveLeadNote(
  initData: string,
  leadId: string,
  field: LeadNoteField,
  text: string,
): Promise<LeadChangeState> {
  return withAdmin<{ status: "ok"; lead: LeadView; changed: boolean }, Exclude<LeadChangeState, { status: "ok" }>>(
    initData,
    "save lead note",
    async (db) => {
      if (!isUuid(leadId)) return { status: "error", code: "not_found" };
      if (!isLeadNoteField(field)) return { status: "error", code: "validation" };
      const note = parseNote(text, field === "reason");
      if (!note.ok) return { status: "error", code: "validation", fieldErrors: { [field]: note.code } };

      return changeResult(await saveQuestionNote(db, leadId, field, note.text));
    },
  );
}
