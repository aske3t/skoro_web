// admin_create_client: миграции client_admin → lead_stages_location_note → location_kinds
// (db-security.md §9, §10, §12).
import { beforeAll, describe, expect, test } from "vitest";
import { count, expectPgError, migratedDb, type Db } from "./db";
import { ADMIN_TG_ID, clientPayload, createClient, insertLead, location, uuid } from "./fixtures";

let db: Db;

beforeAll(async () => {
  db = await migratedDb();
});

/** Сколько строк клиента во всех его таблицах. */
async function clientRows(clientId: string) {
  return {
    clients: await count(db, "select 1 from public.clients where id = $1", [clientId]),
    contacts: await count(db, "select 1 from public.client_contacts where client_id = $1", [clientId]),
    locations: await count(db, "select 1 from public.client_locations where client_id = $1", [clientId]),
    options: await count(db, "select 1 from public.client_options where client_id = $1", [clientId]),
  };
}

const NOTHING = { clients: 0, contacts: 0, locations: 0, options: 0 };

describe("создание", () => {
  test("клиент, контакты по порядку формы, точки и опция с тарифом", async () => {
    const p = clientPayload({
      locations: [location({ note: "Заметка" }), location({ name: "Второй склад" })],
    });
    const id = await createClient(db, p);
    expect(id).toBe(p.client.id);

    const client = await db.query("select status, created_by_tg_id, updated_by_tg_id, ico from public.clients where id = $1", [id]);
    expect(client.rows).toEqual([
      { status: "active", created_by_tg_id: ADMIN_TG_ID, updated_by_tg_id: ADMIN_TG_ID, ico: "12345678" },
    ]);

    const contacts = await db.query<{ name: string }>(
      "select name from public.client_contacts where client_id = $1 order by created_at",
      [id],
    );
    expect(contacts.rows.map((r) => r.name)).toEqual(["Контакт Первый", "Контакт Второй"]);

    const locations = await db.query<{ id: string; note: string | null }>(
      "select id, note from public.client_locations where client_id = $1 order by created_at",
      [id],
    );
    expect(locations.rows).toEqual([
      { id: p.locations[0].id, note: "Заметка" },
      { id: p.locations[1].id, note: null },
    ]);

    const options = await db.query(
      `select so.slug, co.tariff_kind, co.tariff_params, co.form_defaults
       from public.client_options co join public.service_options so on so.id = co.option_id
       where co.client_id = $1`,
      [id],
    );
    expect(options.rows).toEqual([
      { slug: "city_delivery", tariff_kind: "flat", tariff_params: { price: 150 }, form_defaults: {} },
    ]);
  });

  test("повтор с тем же client.id возвращает того же клиента и ничего не дублирует", async () => {
    const p = clientPayload();
    const id = await createClient(db, p);
    const before = await clientRows(id);

    const again = clientPayload({ client: { ...p.client, name: "Другое имя" }, locations: [location()] });
    expect(await createClient(db, again)).toBe(id);

    expect(await clientRows(id)).toEqual(before);
    const name = await db.query("select name from public.clients where id = $1", [id]);
    expect(name.rows).toEqual([{ name: p.client.name }]);
  });
});

describe("всё или ничего", () => {
  test("ошибка на контакте — ни одной строки", async () => {
    const p = clientPayload({ contacts: [{ name: "Контакт", phone: "не телефон" }] });
    await expectPgError(createClient(db, p), { code: "23514" });
    expect(await clientRows(p.client.id)).toEqual(NOTHING);
  });

  test("ошибка на точке — ни одной строки", async () => {
    const p = clientPayload({ locations: [location(), location({ address: "" })] });
    await expectPgError(createClient(db, p), { code: "23514" });
    expect(await clientRows(p.client.id)).toEqual(NOTHING);
  });

  test("ошибка на опции после контактов и точек — ни одной строки, заявка не тронута", async () => {
    const leadId = await insertLead(db, "question");
    const p = clientPayload({
      lead_id: leadId,
      option: { slug: "no_such_option", tariff_kind: "flat", tariff_params: { price: 1 } },
    });
    await expectPgError(createClient(db, p), { message: "option_unavailable" });
    expect(await clientRows(p.client.id)).toEqual(NOTHING);

    const lead = await db.query("select status, client_id, handled_at from public.leads where id = $1", [leadId]);
    expect(lead.rows).toEqual([{ status: "new", client_id: null, handled_at: null }]);
  });

  test("ошибка на тарифе (нет tariff_params) — ни одной строки", async () => {
    const p = clientPayload({ option: { slug: "city_delivery", tariff_kind: "flat" } });
    await expectPgError(createClient(db, p), { code: "23502" });
    expect(await clientRows(p.client.id)).toEqual(NOTHING);
  });
});

describe("заявка", () => {
  test("вопрос → status = 'signed', client_id и кто подписал", async () => {
    const leadId = await insertLead(db, "question", { status: "deciding" });
    const p = clientPayload({ lead_id: leadId });
    const id = await createClient(db, p);

    const lead = await db.query<Record<string, unknown>>(
      "select status, client_id, handled_by_tg_id, handled_by_name, handled_at is not null as handled from public.leads where id = $1",
      [leadId],
    );
    expect(lead.rows).toEqual([
      {
        status: "signed",
        client_id: id,
        handled_by_tg_id: ADMIN_TG_ID,
        handled_by_name: "Тестовый админ",
        handled: true,
      },
    ]);
  });

  test("lead_not_found", async () => {
    const p = clientPayload({ lead_id: uuid() });
    await expectPgError(createClient(db, p), { message: "lead_not_found" });
    expect(await clientRows(p.client.id)).toEqual(NOTHING);
  });

  test("lead_not_question: заявка на доставку", async () => {
    const leadId = await insertLead(db, "delivery");
    const p = clientPayload({ lead_id: leadId });
    await expectPgError(createClient(db, p), { message: "lead_not_question" });
    expect(await clientRows(p.client.id)).toEqual(NOTHING);
  });

  test("lead_already_linked: второй клиент из той же заявки не создаётся", async () => {
    const leadId = await insertLead(db, "question");
    const first = await createClient(db, clientPayload({ lead_id: leadId }));

    const second = clientPayload({ lead_id: leadId });
    await expectPgError(createClient(db, second), { message: "lead_already_linked" });
    expect(await clientRows(second.client.id)).toEqual(NOTHING);

    const lead = await db.query("select client_id from public.leads where id = $1", [leadId]);
    expect(lead.rows).toEqual([{ client_id: first }]);
  });
});

describe("contacts_required", () => {
  test.each([
    ["пустой список", { contacts: [] }],
    ["без ключа contacts", { contacts: undefined }],
  ])("%s — ни одной строки", async (_, overrides) => {
    const p = clientPayload(overrides);
    await expectPgError(createClient(db, p), { message: "contacts_required" });
    expect(await clientRows(p.client.id)).toEqual(NOTHING);
  });
});

describe("тип точки (location_kinds)", () => {
  test("старый формат вызова без is_pickup / is_dropoff — точка забора", async () => {
    const p = clientPayload({ locations: [{ id: uuid(), name: "Склад", address: "Testovací 2, Brno" }] });
    const id = await createClient(db, p);
    const rows = await db.query("select is_pickup, is_dropoff from public.client_locations where client_id = $1", [id]);
    expect(rows.rows).toEqual([{ is_pickup: true, is_dropoff: false }]);
  });

  test("тип сохраняется как передан", async () => {
    const p = clientPayload({
      locations: [
        location({ is_pickup: false, is_dropoff: true }),
        location({ is_pickup: true, is_dropoff: true }),
      ],
    });
    const id = await createClient(db, p);
    const rows = await db.query(
      "select is_pickup, is_dropoff from public.client_locations where client_id = $1 order by created_at",
      [id],
    );
    expect(rows.rows).toEqual([
      { is_pickup: false, is_dropoff: true },
      { is_pickup: true, is_dropoff: true },
    ]);
  });

  test("точка без типа отклоняется client_locations_kind_check — ни одной строки", async () => {
    const p = clientPayload({ locations: [location(), location({ is_pickup: false, is_dropoff: false })] });
    await expectPgError(createClient(db, p), { code: "23514", constraint: "client_locations_kind_check" });
    expect(await clientRows(p.client.id)).toEqual(NOTHING);
  });
});
