import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { argsOf, fail, fakeSupabase, hasCall, ok, type QueryResult } from "@/test-utils/fake-supabase";
import { signInitData } from "@/test-utils/telegram-init-data";

vi.mock("server-only", () => ({}));
vi.mock("../supabase/admin.ts", () => ({ createAdminClient: vi.fn() }));
vi.mock("./announce.ts", () => ({ announceNewClient: vi.fn(), refreshLead: vi.fn() }));
vi.mock("../leads/ares.ts", () => ({ lookupIco: vi.fn() }));
vi.mock("./invite.ts", () => ({ sendContactInvite: vi.fn() }));
vi.mock("../telegram/order-price-client.ts", () => ({ notifyClientAboutPrice: vi.fn() }));
vi.mock("../telegram/price-effects.ts", () => ({ afterPriceAgreed: vi.fn() }));
vi.mock("../telegram/order-notify.ts", () => ({ notifyClientAboutOrder: vi.fn() }));
// Вне запроса Next `after` недоступен: в тесте работа «после ответа» выполняется сразу.
vi.mock("next/server", () => ({ after: (work: () => unknown) => work() }));

import { lookupIco } from "../leads/ares";
import type { LeadNoteField, ManualStage } from "../leads/stages";
import { createAdminClient } from "../supabase/admin";
import { notifyClientAboutPrice } from "../telegram/order-price-client";
import { afterPriceAgreed } from "../telegram/price-effects";
import * as actions from "./actions";
import { announceNewClient, refreshLead } from "./announce";
import * as orderActions from "./order-actions";
import { sendContactInvite } from "./invite";

const SERVICE_TOKEN = "654321:service-test-token";
const CLIENT_TOKEN = "123456:client-test-token";
const ADMIN = { id: 100, first_name: "Анна" };
const CLIENT_ID = "11111111-1111-4111-8111-111111111111";
const LEAD_ID = "22222222-2222-4222-8222-222222222222";

const initData = ({
  token = SERVICE_TOKEN,
  user = ADMIN as { id: number; first_name: string },
  ageSeconds = 60,
  extra = {} as Record<string, string>,
} = {}) =>
  signInitData(
    { auth_date: String(Math.floor(Date.now() / 1000) - ageSeconds), user: JSON.stringify(user), ...extra },
    token,
  );

function forged(): string {
  const params = new URLSearchParams(initData({ user: { id: 999, first_name: "X" } }));
  params.set("user", JSON.stringify(ADMIN));
  return params.toString();
}

function useDb(results: QueryResult[]) {
  const fake = fakeSupabase(results);
  vi.mocked(createAdminClient).mockReturnValue(fake.db);
  return fake.queries;
}

beforeEach(() => {
  vi.mocked(createAdminClient).mockReset();
  vi.mocked(announceNewClient).mockReset();
  vi.mocked(refreshLead).mockReset();
  vi.mocked(lookupIco).mockReset();
  vi.mocked(sendContactInvite).mockReset();
  vi.stubEnv("TELEGRAM_BOT_TOKEN", SERVICE_TOKEN);
  vi.stubEnv("TELEGRAM_CLIENT_BOT_TOKEN", CLIENT_TOKEN);
  vi.stubEnv("TELEGRAM_ADMIN_IDS", "100");
  vi.stubEnv("TELEGRAM_COURIER_IDS", "200");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// Перебираются все экспорты файлов с actions админки: новый action без проверки админа уронит этот
// тест сам, дописывать его для каждого action не нужно (ADR-0007 §2).
describe("access to every admin action", () => {
  const all = [...Object.entries(actions), ...Object.entries(orderActions)] as [string, (...args: unknown[]) => Promise<unknown>][];
  const outsiders: [who: string, initData: () => unknown, code: string][] = [
    ["no initData", () => undefined, "unauthorized"],
    ["empty initData", () => "", "unauthorized"],
    ["an object instead of a string", () => ({ user: ADMIN }), "unauthorized"],
    ["a forged user", forged, "unauthorized"],
    ["the client bot", () => initData({ token: CLIENT_TOKEN }), "unauthorized"],
    ["a session older than a day", () => initData({ ageSeconds: 25 * 3600 }), "unauthorized"],
    ["a courier", () => initData({ user: { id: 200, first_name: "К" } }), "forbidden"],
    ["a stranger", () => initData({ user: { id: 999, first_name: "X" } }), "forbidden"],
  ];

  it("finds the actions", () => expect(all.length).toBeGreaterThan(0));

  it.each(all.flatMap(([name, action]) => outsiders.map(([who, raw, code]) => ({ name, action, who, raw, code }))))(
    "$name refuses $who before touching the database",
    async ({ action, raw, code }) => {
      expect(await action(raw(), CLIENT_ID)).toEqual({ status: "error", code });
      expect(createAdminClient).not.toHaveBeenCalled();
      // Посторонний не может и заставить сервер ходить в ARES или писать в чаты.
      expect(lookupIco).not.toHaveBeenCalled();
      expect(announceNewClient).not.toHaveBeenCalled();
      expect(sendContactInvite).not.toHaveBeenCalled();
      expect(notifyClientAboutPrice).not.toHaveBeenCalled();
      expect(afterPriceAgreed).not.toHaveBeenCalled();
    },
  );

  it("covers the order page actions too", () => {
    expect(all.map(([name]) => name)).toEqual(expect.arrayContaining(["loadOrder", "setOrderPrice", "confirmOrderPrice", "cancelOrderBeforePrice"]));
  });
});

describe("openAdmin", () => {
  const withLead = (value = `lead_${LEAD_ID}`) => initData({ extra: { start_param: value } });

  it("leads to the list without a lead", async () => {
    const queries = useDb([]);
    expect(await actions.openAdmin(initData())).toEqual({ status: "ok", to: "clients" });
    expect(await actions.openAdmin(withLead("lead_1"))).toEqual({ status: "ok", to: "clients" });
    expect(queries).toEqual([]);
  });

  it("leads to the lead card; the card page checks the lead itself", async () => {
    const queries = useDb([]);
    expect(await actions.openAdmin(withLead(`lead_${LEAD_ID.toUpperCase()}`))).toEqual({ status: "ok", to: "lead", leadId: LEAD_ID });
    expect(queries).toEqual([]);
  });

  it("leads to the order from «Открыть заказ» (ADR-0008 §6)", async () => {
    const queries = useDb([]);
    expect(await actions.openAdmin(withLead(`order_${CLIENT_ID}`))).toEqual({ status: "ok", to: "order", orderId: CLIENT_ID });
    expect(await actions.openAdmin(withLead("order_1"))).toEqual({ status: "ok", to: "clients" });
    expect(queries).toEqual([]);
  });
});

describe("inviteContact", () => {
  const CONTACT_ID = "33333333-3333-4333-8333-333333333333";

  it("sends the invite to the admin who pressed the button", async () => {
    useDb([]);
    vi.mocked(sendContactInvite).mockResolvedValue({ status: "sent", expiresAt: "2026-12-27T12:00:00.000Z" });
    expect(await actions.inviteContact(initData(), CONTACT_ID)).toEqual({ status: "ok", expiresAt: "2026-12-27T12:00:00.000Z" });
    expect(vi.mocked(sendContactInvite).mock.calls[0].slice(1, 3)).toEqual([ADMIN.id, CONTACT_ID]);
  });

  it.each([
    ["not_configured", "invite_not_configured"],
    ["unavailable", "invite_unavailable"],
    ["no_chat", "invite_no_chat"],
  ] as const)("maps %s to %s", async (status, code) => {
    useDb([]);
    vi.mocked(sendContactInvite).mockResolvedValue({ status });
    expect(await actions.inviteContact(initData(), CONTACT_ID)).toEqual({ status: "error", code });
  });

  it("answers not_found to a bad id without sending anything", async () => {
    useDb([]);
    expect(await actions.inviteContact(initData(), "1 or 1=1")).toEqual({ status: "error", code: "not_found" });
    expect(sendContactInvite).not.toHaveBeenCalled();
  });

  it("answers server_error when sending fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    useDb([]);
    vi.mocked(sendContactInvite).mockRejectedValue(new Error("invite message failed"));
    expect(await actions.inviteContact(initData(), CONTACT_ID)).toEqual({ status: "error", code: "server_error" });
  });
});

describe("loadClients", () => {
  it("returns the list", async () => {
    const client = { id: CLIENT_ID, name: "Клиент А", type: "company", ico: "12345678", status: "active" };
    useDb([ok([{ ...client, client_contacts: [{ id: "1" }, { id: "2" }] }])]);
    expect(await actions.loadClients(initData())).toEqual({ status: "ok", clients: [{ ...client, contacts: 2 }] });
  });

  it("logs only the code of a database error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    useDb([{ data: null, error: { code: "22P02", message: "invalid input: «Клиент А»" } }]);
    expect(await actions.loadClients(initData())).toEqual({ status: "error", code: "server_error" });
    expect(log.mock.calls.flat().join(" ")).toContain("22P02");
    expect(log.mock.calls.flat().join(" ")).not.toContain("Клиент А");
  });
});

describe("loadClient", () => {
  it.each(["", "1", `${CLIENT_ID} or 1=1`, { id: CLIENT_ID }])("answers not_found to a bad id %j", async (id) => {
    const queries = useDb([]);
    expect(await actions.loadClient(initData(), id as string)).toEqual({ status: "error", code: "not_found" });
    expect(queries).toEqual([]);
  });

  it("answers not_found to an unknown client and server_error to a failed query", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    useDb([ok(null), ok([])]);
    expect(await actions.loadClient(initData(), CLIENT_ID)).toEqual({ status: "error", code: "not_found" });
    useDb([ok(null), fail("42501")]);
    expect(await actions.loadClient(initData(), CLIENT_ID)).toEqual({ status: "error", code: "server_error" });
  });
});

const SLOTS = ok([
  { slug: "day", label: "День", base_price: 150 },
  { slug: "evening", label: "Вечер", base_price: 200 },
]);
const newClient = (over: Record<string, unknown> = {}) => ({
  id: CLIENT_ID,
  leadId: LEAD_ID,
  client: { type: "person", name: "Клиент А", ico: "", email: "", phone: "", defaultPaymentMethod: "cash" },
  contacts: [{ name: "Анна", phone: "777 000 111", email: "" }],
  locations: [],
  option: { tariffKind: "slot_table", prices: { day: "120", evening: "180,50" } },
  ...over,
});
const LEAD_ROW = {
  id: LEAD_ID,
  number: 7,
  kind: "question",
  client_id: null,
  first_name: "Пётр",
  last_name: "П",
  email: "p@example.com",
  phone: "+420777000111",
  message: "Хотим работать",
};

describe("loadNewClientForm", () => {
  it("gives the slots, and the lead to prefill from", async () => {
    useDb([SLOTS]);
    expect(await actions.loadNewClientForm(initData(), "")).toMatchObject({ to: "form", lead: null, slots: [{ slug: "day", basePrice: 150 }, {}] });

    useDb([ok(LEAD_ROW), SLOTS]);
    expect(await actions.loadNewClientForm(initData(), LEAD_ID)).toMatchObject({
      to: "form",
      lead: { id: LEAD_ID, number: 7, name: "Пётр П", email: "p@example.com", phone: "+420777000111", message: "Хотим работать" },
    });
  });

  it("leads to the client already created from the lead", async () => {
    useDb([ok({ ...LEAD_ROW, client_id: CLIENT_ID })]);
    expect(await actions.loadNewClientForm(initData(), LEAD_ID)).toEqual({ status: "ok", to: "client", clientId: CLIENT_ID });
  });

  it.each([
    ["a broken id", "lead_1", [], "not_found"],
    ["a delivery lead", LEAD_ID, [ok({ ...LEAD_ROW, kind: "delivery" })], "lead_not_question"],
  ])("refuses %s", async (_, id, results, code) => {
    useDb(results);
    expect(await actions.loadNewClientForm(initData(), id)).toEqual({ status: "error", code });
  });
});

describe("findCompany", () => {
  it("asks ARES only about a valid IČO", async () => {
    useDb([]);
    vi.mocked(lookupIco).mockResolvedValue({ status: "found", name: "ČEZ, a. s.", address: null });
    expect(await actions.findCompany(initData(), "452 74 649")).toEqual({ status: "ok", result: { status: "found", name: "ČEZ, a. s." } });
    expect(await actions.findCompany(initData(), "123")).toEqual({ status: "ok", result: { status: "invalid" } });
    expect(lookupIco).toHaveBeenCalledOnce();
  });
});

describe("checkNewClient", () => {
  it("returns the data as it will be saved", async () => {
    useDb([SLOTS]);
    expect(await actions.checkNewClient(initData(), newClient())).toMatchObject({
      status: "ok",
      client: { contacts: [{ phone: "+420777000111" }], option: { tariffParams: { default: { day: 120, evening: 180.5 } } } },
    });
  });

  it("returns field errors", async () => {
    useDb([SLOTS]);
    expect(await actions.checkNewClient(initData(), newClient({ option: { tariffKind: "slot_table", prices: { day: "120" } } }))).toEqual({
      status: "error",
      code: "validation",
      fieldErrors: { "option.prices.evening": "required" },
    });
  });
});

describe("createClient", () => {
  it("creates the client on behalf of the admin and announces it", async () => {
    const queries = useDb([SLOTS, ok(null), ok(CLIENT_ID)]);
    // Подставить другого админа через форму нельзя: он берётся из подписанного initData.
    const raw = newClient({ created_by_tg_id: 1, created_by_name: "Чужой" });
    expect(await actions.createClient(initData(), raw)).toEqual({ status: "ok", clientId: CLIENT_ID });

    const [, fn, args] = queries[2][0] as [string, string, { p: Record<string, unknown> }];
    expect(fn).toBe("admin_create_client");
    expect(args.p).toMatchObject({ lead_id: LEAD_ID, created_by_tg_id: 100, created_by_name: "Анна" });
    expect(vi.mocked(announceNewClient).mock.calls.map(([, report]) => report)).toEqual([
      { name: "Клиент А", contacts: 1, locations: 0, adminName: "Анна", leadId: LEAD_ID },
    ]);
  });

  it("answers a repeated submit with the same client and stays silent in the chat", async () => {
    const queries = useDb([SLOTS, ok({ id: CLIENT_ID })]);
    expect(await actions.createClient(initData(), newClient())).toEqual({ status: "ok", clientId: CLIENT_ID });
    expect(queries).toHaveLength(2);
    expect(announceNewClient).not.toHaveBeenCalled();
  });

  it("writes nothing when a field is wrong", async () => {
    const queries = useDb([SLOTS]);
    expect(await actions.createClient(initData(), newClient({ contacts: [] }))).toMatchObject({ code: "validation" });
    expect(queries).toHaveLength(1);
  });

  it("points to the client another admin has already created from the lead", async () => {
    const other = "11111111-1111-4111-8111-222222222222";
    useDb([SLOTS, ok(null), { data: null, error: { code: "P0001", message: "lead_already_linked" } }, ok({ ...LEAD_ROW, client_id: other })]);
    expect(await actions.createClient(initData(), newClient())).toEqual({ status: "error", code: "lead_already_linked", clientId: other });
    expect(announceNewClient).not.toHaveBeenCalled();
  });

  it("keeps the client's data out of the log when the database refuses", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    useDb([SLOTS, ok(null), { data: null, error: { code: "23514", message: "Failing row contains (Клиент А, +420777000111)" } }]);
    expect(await actions.createClient(initData(), newClient())).toEqual({ status: "error", code: "server_error" });
    expect(log.mock.calls.flat().join(" ")).toBe("[clients] create client failed: db error 23514");
  });
});

describe("client services (ADR-0008 §8)", () => {
  const SERVICE_ID = "33333333-3333-4333-8333-333333333333";
  const SHOP = "44444444-4444-4444-8444-444444444444";
  const DEPOT = "55555555-5555-4555-8555-555555555555";
  const CLIENT_ROW = ok({
    name: "Клиент А",
    client_locations: [
      { id: SHOP, name: "Магазин", is_pickup: true, is_dropoff: false, active: true },
      { id: DEPOT, name: "Склад", is_pickup: false, is_dropoff: true, active: true },
      { id: "66666666-6666-4666-8666-666666666666", name: "Старый", is_pickup: true, is_dropoff: true, active: false },
    ],
  });
  const service = (over: Record<string, unknown> = {}) => ({
    id: SERVICE_ID,
    name: "Забор",
    points: { pickup: [], delivery: [SHOP] },
    option: { tariffKind: "flat", price: "150", buyoutFee: "50", buyoutLimit: "3000", deliveryLocationId: SHOP },
    ...over,
  });

  it("gives the form the client's name, the slots and the enabled points", async () => {
    useDb([CLIENT_ROW, SLOTS]);
    expect(await actions.loadNewServiceForm(initData(), CLIENT_ID)).toEqual({
      status: "ok",
      clientName: "Клиент А",
      slots: [
        { slug: "day", label: "День", basePrice: 150 },
        { slug: "evening", label: "Вечер", basePrice: 200 },
      ],
      locations: [
        { id: SHOP, name: "Магазин", isPickup: true, isDropoff: false },
        { id: DEPOT, name: "Склад", isPickup: false, isDropoff: true },
      ],
    });
  });

  it("answers not_found to a broken id and an unknown client", async () => {
    expect(await actions.loadNewServiceForm(initData(), "x")).toEqual({ status: "error", code: "not_found" });
    useDb([ok(null)]);
    expect(await actions.loadNewServiceForm(initData(), CLIENT_ID)).toEqual({ status: "error", code: "not_found" });
  });

  it("adds the service on behalf of the admin", async () => {
    const queries = useDb([CLIENT_ROW, SLOTS, ok(SERVICE_ID)]);
    expect(await actions.addClientService(initData(), CLIENT_ID, service())).toEqual({ status: "ok" });

    const [, fn, args] = queries[2][0] as [string, string, { p: Record<string, unknown> }];
    expect(fn).toBe("admin_add_client_service");
    expect(args.p).toEqual({
      client_id: CLIENT_ID,
      service: { id: SERVICE_ID, name: "Забор", form_kind: "city_delivery" },
      option: {
        tariff_kind: "flat",
        tariff_params: { price: 150, extras: { buyoutFee: 50, buyoutLimit: 3000 } },
        form_defaults: { deliveryLocationId: SHOP, points: { pickup: [], delivery: [SHOP] } },
      },
      created_by_tg_id: 100,
    });
  });

  it("does not give a role to a disabled point", async () => {
    const queries = useDb([CLIENT_ROW, SLOTS]);
    const points = { pickup: ["66666666-6666-4666-8666-666666666666"], delivery: [] };
    const option = { tariffKind: "flat", price: "150" };
    expect(await actions.addClientService(initData(), CLIENT_ID, service({ points, option }))).toEqual({
      status: "error",
      code: "validation",
      fieldErrors: { points: "invalid" },
    });
    expect(queries).toHaveLength(2);
  });

  it("writes nothing when a field is wrong", async () => {
    const queries = useDb([CLIENT_ROW, SLOTS]);
    expect(await actions.addClientService(initData(), CLIENT_ID, service({ name: "" }))).toEqual({
      status: "error",
      code: "validation",
      fieldErrors: { name: "required" },
    });
    expect(queries).toHaveLength(2);
  });

  it("answers not_found when the client is gone", async () => {
    useDb([ok(null)]);
    expect(await actions.addClientService(initData(), CLIENT_ID, service())).toEqual({ status: "error", code: "not_found" });
    useDb([CLIENT_ROW, SLOTS, { data: null, error: { code: "P0001", message: "client_not_found" } }]);
    expect(await actions.addClientService(initData(), CLIENT_ID, service())).toEqual({ status: "error", code: "not_found" });
  });
});

describe("client points (step 4)", () => {
  const POINT = "44444444-4444-4444-8444-444444444444";
  const UPDATED_AT = "2026-12-21T10:00:00.123456+00:00";
  const fields = (over: Record<string, unknown> = {}) => ({
    name: "Склад",
    address: "Skladová 1, Brno",
    contactName: "",
    contactPhone: "",
    note: "",
    isPickup: false,
    isDropoff: true,
    ...over,
  });
  const LOCATION_ROW = ok({
    id: POINT,
    name: "Склад",
    address: "Skladová 1, Brno",
    contact_name: null,
    contact_phone: null,
    note: null,
    active: true,
    is_pickup: true,
    is_dropoff: false,
    updated_at: UPDATED_AT,
    clients: { name: "Клиент А", client_options: [] },
  });

  it("gives the new point form the client's name", async () => {
    useDb([ok({ name: "Клиент А" })]);
    expect(await actions.loadNewLocationForm(initData(), CLIENT_ID)).toEqual({ status: "ok", clientName: "Клиент А" });
    useDb([ok(null)]);
    expect(await actions.loadNewLocationForm(initData(), CLIENT_ID)).toEqual({ status: "error", code: "not_found" });
    expect(await actions.loadNewLocationForm(initData(), "x")).toEqual({ status: "error", code: "not_found" });
  });

  it("adds a point on behalf of the admin", async () => {
    const queries = useDb([ok(null)]);
    expect(await actions.addLocation(initData(), CLIENT_ID, { id: POINT, ...fields() })).toEqual({ status: "ok" });
    expect(queries[0][0]).toEqual(["from", "client_locations"]);
    expect(argsOf(queries[0], "insert")).toEqual([
      {
        id: POINT,
        client_id: CLIENT_ID,
        name: "Склад",
        address: "Skladová 1, Brno",
        contact_name: null,
        contact_phone: null,
        note: null,
        is_pickup: false,
        is_dropoff: true,
        updated_by_tg_id: 100,
      },
    ]);
  });

  it("does not add a second point when the same form comes again", async () => {
    useDb([fail("23505")]);
    expect(await actions.addLocation(initData(), CLIENT_ID, { id: POINT, ...fields() })).toEqual({ status: "ok" });
  });

  it("answers not_found when the client is gone and writes nothing on a wrong field", async () => {
    useDb([fail("23503")]);
    expect(await actions.addLocation(initData(), CLIENT_ID, { id: POINT, ...fields() })).toEqual({ status: "error", code: "not_found" });
    const queries = useDb([]);
    expect(await actions.addLocation(initData(), CLIENT_ID, { id: POINT, ...fields({ isDropoff: false }) })).toEqual({
      status: "error",
      code: "validation",
      fieldErrors: { kind: "required" },
    });
    expect(queries).toHaveLength(0);
  });

  it("opens a point of this client only", async () => {
    const queries = useDb([LOCATION_ROW]);
    expect(await actions.loadLocationForm(initData(), CLIENT_ID, POINT)).toMatchObject({
      status: "ok",
      clientName: "Клиент А",
      location: { id: POINT, updatedAt: UPDATED_AT },
      refs: { pickup: [], delivery: [] },
    });
    expect(hasCall(queries[0], "eq", "client_id", CLIENT_ID)).toBe(true);
    useDb([ok(null)]);
    expect(await actions.loadLocationForm(initData(), CLIENT_ID, POINT)).toEqual({ status: "error", code: "not_found" });
    expect(await actions.loadLocationForm(initData(), CLIENT_ID, "x")).toEqual({ status: "error", code: "not_found" });
  });

  it("saves the point with its load time through admin_update_location", async () => {
    const queries = useDb([ok("2026-12-21T11:00:00+00:00")]);
    const raw = { ...fields(), updatedAt: UPDATED_AT };
    expect(await actions.updateLocation(initData(), CLIENT_ID, POINT, raw)).toEqual({ status: "ok" });
    const [, fn, args] = queries[0][0] as [string, string, { p: Record<string, unknown> }];
    expect(fn).toBe("admin_update_location");
    expect(args.p).toMatchObject({
      client_id: CLIENT_ID,
      location_id: POINT,
      updated_at: UPDATED_AT,
      location: { is_pickup: false, is_dropoff: true },
      updated_by_tg_id: 100,
    });
  });

  it("answers conflict when another admin changed the point first", async () => {
    useDb([{ data: null, error: { code: "P0001", message: "conflict" } }]);
    const raw = { ...fields(), updatedAt: UPDATED_AT };
    expect(await actions.updateLocation(initData(), CLIENT_ID, POINT, raw)).toEqual({ status: "error", code: "conflict" });
    useDb([{ data: null, error: { code: "P0001", message: "location_not_found" } }]);
    expect(await actions.updateLocation(initData(), CLIENT_ID, POINT, raw)).toEqual({ status: "error", code: "not_found" });
  });

  it("writes nothing on a wrong field or without the load time", async () => {
    const queries = useDb([]);
    expect(await actions.updateLocation(initData(), CLIENT_ID, POINT, { ...fields({ name: "" }), updatedAt: UPDATED_AT })).toEqual({
      status: "error",
      code: "validation",
      fieldErrors: { name: "required" },
    });
    expect(await actions.updateLocation(initData(), CLIENT_ID, POINT, fields())).toEqual({ status: "error", code: "conflict" });
    expect(await actions.updateLocation(initData(), CLIENT_ID, "x", fields())).toEqual({ status: "error", code: "not_found" });
    expect(queries).toHaveLength(0);
  });

  it("disables a point only if nobody changed it since the card was loaded", async () => {
    const queries = useDb([ok([{ updated_at: "2026-12-21T11:00:00.000+00:00" }])]);
    expect(await actions.setLocationActive(initData(), CLIENT_ID, POINT, false, UPDATED_AT)).toEqual({
      status: "ok",
      active: false,
      updatedAt: "2026-12-21T11:00:00.000+00:00",
    });
    expect(argsOf(queries[0], "update")).toEqual([
      expect.objectContaining({ active: false, updated_by_tg_id: 100, updated_at: expect.any(String) }),
    ]);
    expect(hasCall(queries[0], "eq", "id", POINT)).toBe(true);
    expect(hasCall(queries[0], "eq", "client_id", CLIENT_ID)).toBe(true);
    expect(hasCall(queries[0], "eq", "updated_at", UPDATED_AT)).toBe(true);
  });

  it("tells a conflict from a missing point when nothing was updated", async () => {
    useDb([ok([]), ok({ id: POINT })]);
    expect(await actions.setLocationActive(initData(), CLIENT_ID, POINT, true, UPDATED_AT)).toEqual({ status: "error", code: "conflict" });
    useDb([ok([]), ok(null)]);
    expect(await actions.setLocationActive(initData(), CLIENT_ID, POINT, true, UPDATED_AT)).toEqual({ status: "error", code: "not_found" });
  });

  it("refuses a strange switch without a query", async () => {
    const queries = useDb([]);
    expect(await actions.setLocationActive(initData(), CLIENT_ID, POINT, "yes" as unknown as boolean, UPDATED_AT)).toEqual({
      status: "error",
      code: "validation",
    });
    expect(await actions.setLocationActive(initData(), CLIENT_ID, POINT, true, "вчера")).toEqual({ status: "error", code: "conflict" });
    expect(queries).toHaveLength(0);
  });
});

describe("editing a client service (step 4)", () => {
  const OPTION_ID = "33333333-3333-4333-8333-333333333333";
  const SHOP = "44444444-4444-4444-8444-444444444444";
  const OLD = "66666666-6666-4666-8666-666666666666";
  const UPDATED_AT = "2026-12-22T09:00:00.123456+00:00";
  const optionRow = (formDefaults: unknown = { points: { pickup: [], delivery: [SHOP] } }) =>
    ok({
      id: OPTION_ID,
      custom_name: null,
      active: true,
      updated_at: UPDATED_AT,
      tariff_kind: "flat",
      tariff_params: { price: 150 },
      form_defaults: formDefaults,
      service_options: { name: "Забор" },
      clients: { name: "Клиент А" },
    });
  const LOCATIONS = ok([
    { id: SHOP, name: "Магазин", is_pickup: true, is_dropoff: false, active: true },
    { id: OLD, name: "Старый", is_pickup: true, is_dropoff: true, active: false },
  ]);
  const edit = (over: Record<string, unknown> = {}) => ({
    name: "Забор",
    points: { pickup: [], delivery: [SHOP, OLD] },
    option: { tariffKind: "flat", price: "170", deliveryLocationId: SHOP },
    updatedAt: UPDATED_AT,
    ...over,
  });

  it("opens the service with the slots and all points of the client", async () => {
    useDb([optionRow(), LOCATIONS, SLOTS]);
    expect(await actions.loadServiceForm(initData(), CLIENT_ID, OPTION_ID)).toMatchObject({
      status: "ok",
      clientName: "Клиент А",
      service: { id: OPTION_ID, name: "Забор", hasRoles: true, updatedAt: UPDATED_AT },
      form: { option: { tariffKind: "flat", price: "150" } },
      locations: [{ id: SHOP }, { id: OLD, active: false }],
    });
    useDb([ok(null), LOCATIONS, SLOTS]);
    expect(await actions.loadServiceForm(initData(), CLIENT_ID, OPTION_ID)).toEqual({ status: "error", code: "not_found" });
    expect(await actions.loadServiceForm(initData(), CLIENT_ID, "x")).toEqual({ status: "error", code: "not_found" });
  });

  it("saves the service only if nobody changed it since the form was loaded", async () => {
    const queries = useDb([optionRow(), LOCATIONS, SLOTS, ok([{ id: OPTION_ID }])]);
    expect(await actions.updateClientService(initData(), CLIENT_ID, OPTION_ID, edit())).toEqual({ status: "ok" });
    expect(argsOf(queries[3], "update")).toEqual([
      {
        custom_name: null,
        tariff_kind: "flat",
        tariff_params: { price: 170 },
        // Роль отключённой точки сохраняется: включённая точка вернётся в услугу.
        form_defaults: { deliveryLocationId: SHOP, points: { pickup: [], delivery: [SHOP, OLD] } },
        updated_by_tg_id: 100,
        updated_at: expect.any(String),
      },
    ]);
    expect(hasCall(queries[3], "eq", "id", OPTION_ID)).toBe(true);
    expect(hasCall(queries[3], "eq", "client_id", CLIENT_ID)).toBe(true);
    expect(hasCall(queries[3], "eq", "updated_at", UPDATED_AT)).toBe(true);
  });

  it("answers conflict when another admin saved first", async () => {
    useDb([optionRow(), LOCATIONS, SLOTS, ok([])]);
    expect(await actions.updateClientService(initData(), CLIENT_ID, OPTION_ID, edit())).toEqual({ status: "error", code: "conflict" });
    const queries = useDb([optionRow(), LOCATIONS, SLOTS]);
    expect(await actions.updateClientService(initData(), CLIENT_ID, OPTION_ID, edit({ updatedAt: "2026-12-22T08:00:00+00:00" }))).toEqual({
      status: "error",
      code: "conflict",
    });
    expect(queries).toHaveLength(3);
  });

  it("does not take roles for a service that has none: its points go by their kind", async () => {
    const queries = useDb([optionRow({ pickupLocationId: SHOP }), LOCATIONS, SLOTS, ok([{ id: OPTION_ID }])]);
    const option = { tariffKind: "flat", price: "170", pickupLocationId: SHOP };
    expect(await actions.updateClientService(initData(), CLIENT_ID, OPTION_ID, edit({ option }))).toEqual({ status: "ok" });
    expect(argsOf(queries[3], "update")?.[0]).toMatchObject({ form_defaults: { pickupLocationId: SHOP } });
    expect(JSON.stringify(argsOf(queries[3], "update"))).not.toContain("points");
  });

  it("writes nothing on a wrong field and answers not_found for another client's service", async () => {
    const queries = useDb([optionRow(), LOCATIONS, SLOTS]);
    expect(await actions.updateClientService(initData(), CLIENT_ID, OPTION_ID, edit({ name: " " }))).toEqual({
      status: "error",
      code: "validation",
      fieldErrors: { name: "required" },
    });
    expect(queries).toHaveLength(3);
    useDb([ok(null), LOCATIONS, SLOTS]);
    expect(await actions.updateClientService(initData(), CLIENT_ID, OPTION_ID, edit())).toEqual({ status: "error", code: "not_found" });
  });

  it("disables a service with the same guard as a point", async () => {
    const queries = useDb([ok([{ updated_at: "2026-12-22T10:00:00.000+00:00" }])]);
    expect(await actions.setServiceActive(initData(), CLIENT_ID, OPTION_ID, false, UPDATED_AT)).toEqual({
      status: "ok",
      active: false,
      updatedAt: "2026-12-22T10:00:00.000+00:00",
    });
    expect(queries[0][0]).toEqual(["from", "client_options"]);
    expect(hasCall(queries[0], "eq", "updated_at", UPDATED_AT)).toBe(true);
    useDb([ok([]), ok({ id: OPTION_ID })]);
    expect(await actions.setServiceActive(initData(), CLIENT_ID, OPTION_ID, true, UPDATED_AT)).toEqual({ status: "error", code: "conflict" });
  });
});

describe("leads", () => {
  const row = {
    ...LEAD_ROW,
    created_at: "2026-12-17T09:00:00Z",
    status: "deciding",
    handled_by_name: "Анна",
    handled_at: "2026-12-17T10:00:00Z",
    tg_chat_id: -100777,
    tg_message_id: 5,
    utm: { utm_source: "google" },
    clients: null,
  };

  it("lists leads without the card position and UTM", async () => {
    useDb([ok([row])]);
    const state = await actions.loadLeads(initData());
    expect(state).toMatchObject({ status: "ok", leads: [{ id: LEAD_ID, status: "deciding", name: "Пётр П", client: null }] });
    expect(JSON.stringify(state)).not.toMatch(/100777|utm|google/);
  });

  it("opens one lead with its note and reason, but not a delivery lead or a broken id", async () => {
    const queries = useDb([ok({ ...row, admin_note: "Перезвонить", decline_reason: null }), ok(null)]);
    expect(await actions.loadLead(initData(), LEAD_ID)).toMatchObject({
      status: "ok",
      lead: { id: LEAD_ID, note: "Перезвонить", declineReason: null },
    });
    expect(hasCall(queries[0], "eq", "kind", "question")).toBe(true);
    expect(await actions.loadLead(initData(), LEAD_ID)).toEqual({ status: "error", code: "not_found" });
    expect(await actions.loadLead(initData(), "lead_1")).toEqual({ status: "error", code: "not_found" });
    expect(queries).toHaveLength(2);
  });

  it("changes the stage and rebuilds the card in the group", async () => {
    useDb([ok(row)]);
    expect(await actions.setLeadStage(initData(), LEAD_ID, "deciding")).toMatchObject({ status: "ok", changed: true });
    expect(vi.mocked(refreshLead).mock.calls.map(([, id]) => id)).toEqual([LEAD_ID]);
  });

  it("declines only with a reason, saved trimmed", async () => {
    let queries = useDb([]);
    for (const reason of [undefined, "", "   "]) {
      expect(await actions.setLeadStage(initData(), LEAD_ID, "declined", reason)).toEqual({
        status: "error",
        code: "validation",
        fieldErrors: { reason: "required" },
      });
    }
    expect(await actions.setLeadStage(initData(), LEAD_ID, "declined", "x".repeat(1001))).toMatchObject({
      fieldErrors: { reason: "too_long" },
    });
    expect(queries).toEqual([]);

    queries = useDb([ok({ ...row, status: "declined", decline_reason: "Дорого" })]);
    expect(await actions.setLeadStage(initData(), LEAD_ID, "declined", "  Дорого  ")).toMatchObject({
      status: "ok",
      lead: { status: "declined", declineReason: "Дорого" },
    });
    expect(argsOf(queries[0], "update")?.[0]).toMatchObject({ status: "declined", decline_reason: "Дорого", handled_by_name: "Анна" });
  });

  it("does not rebuild the card when another admin was first", async () => {
    useDb([ok(null), ok({ ...row, status: "signed" })]);
    expect(await actions.setLeadStage(initData(), LEAD_ID, "deciding")).toMatchObject({ status: "ok", changed: false });
    expect(refreshLead).not.toHaveBeenCalled();
  });

  it("does not accept signed, an unknown stage or a broken id", async () => {
    const queries = useDb([]);
    for (const stage of ["signed", "new", "", null]) {
      expect(await actions.setLeadStage(initData(), LEAD_ID, stage as ManualStage)).toEqual({ status: "error", code: "validation" });
    }
    expect(await actions.setLeadStage(initData(), "1", "deciding")).toEqual({ status: "error", code: "not_found" });
    expect(queries).toEqual([]);
  });

  it("saves the note, clears it with an empty text and leaves the card in the group alone", async () => {
    const queries = useDb([ok({ ...row, admin_note: "Перезвонить в январе" }), ok({ ...row, admin_note: null })]);
    expect(await actions.saveLeadNote(initData(), LEAD_ID, "note", " Перезвонить в январе ")).toMatchObject({
      status: "ok",
      changed: true,
      lead: { note: "Перезвонить в январе" },
    });
    expect(await actions.saveLeadNote(initData(), LEAD_ID, "note", "  ")).toMatchObject({ status: "ok", lead: { note: null } });
    expect(queries.map((q) => argsOf(q, "update")?.[0])).toEqual([{ admin_note: "Перезвонить в январе" }, { admin_note: null }]);
    expect(refreshLead).not.toHaveBeenCalled();
  });

  it("refuses an empty reason, a long note, an unknown field and a broken id", async () => {
    const queries = useDb([]);
    expect(await actions.saveLeadNote(initData(), LEAD_ID, "reason", "")).toEqual({
      status: "error",
      code: "validation",
      fieldErrors: { reason: "required" },
    });
    expect(await actions.saveLeadNote(initData(), LEAD_ID, "note", "x".repeat(1001))).toMatchObject({
      fieldErrors: { note: "too_long" },
    });
    expect(await actions.saveLeadNote(initData(), LEAD_ID, "note", { text: "x" } as unknown as string)).toMatchObject({
      fieldErrors: { note: "invalid" },
    });
    expect(await actions.saveLeadNote(initData(), LEAD_ID, "status" as LeadNoteField, "x")).toEqual({ status: "error", code: "validation" });
    expect(await actions.saveLeadNote(initData(), "1", "note", "x")).toEqual({ status: "error", code: "not_found" });
    expect(queries).toEqual([]);
  });
});
