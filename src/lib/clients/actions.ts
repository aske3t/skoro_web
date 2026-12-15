"use server";

import { checkLeadStart, listClients, loadClientCard } from "./queries.ts";
import { isUuid, parseLeadStart } from "./start-param.ts";
import type { ClientCardData, ClientListItem } from "./view.ts";
import { withAdmin, type AdminError } from "./with-admin.ts";

// Server Actions админки клиентов (ADR-0007 §2). Каждый доступен любому запросу из интернета,
// поэтому каждый — целиком внутри withAdmin. Тест перебирает все экспорты этого файла.

export type OpenAdminState =
  | { status: "ok"; to: "clients" }
  | { status: "ok"; to: "client"; clientId: string }
  | { status: "ok"; to: "new"; leadId: string }
  | AdminError;

/** Точка входа: список или, по прямой ссылке с заявки, — форма либо уже созданный клиент. */
export async function openAdmin(initData: string): Promise<OpenAdminState> {
  return withAdmin<Exclude<OpenAdminState, AdminError>>(initData, "open admin", async (db, admin) => {
    const leadId = parseLeadStart(admin.startParam);
    if (!leadId) return { status: "ok", to: "clients" };

    const lead = await checkLeadStart(db, leadId);
    if (!lead.ok) return { status: "error", code: lead.code };
    return lead.clientId
      ? { status: "ok", to: "client", clientId: lead.clientId }
      : { status: "ok", to: "new", leadId };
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
