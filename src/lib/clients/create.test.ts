import { describe, expect, it } from "vitest";
import { buildCreatePayload, createErrorCode, parseNewClient } from "./create";

const CLIENT = "00000000-0000-4000-8000-000000000001";
const LEAD = "00000000-0000-4000-8000-000000000002";
const POINT = "00000000-0000-4000-8000-000000000003";
const DEPOT = "00000000-0000-4000-8000-000000000004";
const BOTH = "00000000-0000-4000-8000-000000000005";
const SLOTS = ["express", "slot_day"];

const form = (over = {}) => ({
  id: CLIENT,
  leadId: LEAD,
  client: { type: "company", name: "Клиент А", ico: "27074358", email: "", phone: "", defaultPaymentMethod: "invoice" },
  contacts: [
    { name: "Анна", phone: "777 000 111", email: "anna@example.test" },
    { name: "Борис", phone: "777 000 222", email: "" },
  ],
  locations: [{ id: POINT, name: "Склад", address: "Brno 1", contactName: "", contactPhone: "", note: " Вход со двора " }],
  option: {
    tariffKind: "slot_table",
    prices: { express: "220", slot_day: "140" },
    locationPrices: { [POINT]: { express: "200" } },
    pickupLocationId: POINT,
  },
  ...over,
});

const payloadOf = (raw: unknown) => {
  const parsed = parseNewClient(raw, SLOTS);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.fieldErrors));
  return buildCreatePayload(parsed.data, { telegramId: 42, name: "Админ" });
};

describe("buildCreatePayload", () => {
  it("matches the keys admin_create_client reads", () => {
    expect(payloadOf(form())).toEqual({
      client: {
        id: CLIENT,
        type: "company",
        name: "Клиент А",
        ico: "27074358",
        email: null,
        phone: null,
        default_payment_method: "invoice",
      },
      contacts: [
        { name: "Анна", phone: "+420777000111", email: "anna@example.test" },
        { name: "Борис", phone: "+420777000222", email: null },
      ],
      locations: [
        {
          id: POINT,
          name: "Склад",
          address: "Brno 1",
          contact_name: null,
          contact_phone: null,
          note: "Вход со двора",
          is_pickup: true,
          is_dropoff: false,
        },
      ],
      option: {
        slug: "city_delivery",
        tariff_kind: "slot_table",
        tariff_params: { default: { express: 220, slot_day: 140 }, byLocation: { [POINT]: { express: 200 } } },
        form_defaults: { pickupLocationId: POINT },
      },
      lead_id: LEAD,
      created_by_tg_id: 42,
      created_by_name: "Админ",
    });
  });

  it("works without a lead and without locations", () => {
    const payload = payloadOf(form({ leadId: undefined, locations: [], option: { tariffKind: "flat", price: "200" } }));
    expect(payload).toMatchObject({ lead_id: null, locations: [], option: { tariff_params: { price: 200 }, form_defaults: {} } });
  });

  it("passes the location kind", () => {
    const depot = { id: DEPOT, name: "Депо", address: "Brno 5", isPickup: false, isDropoff: true };
    const both = { id: BOTH, name: "Офис", address: "Brno 7", isPickup: true, isDropoff: true };
    const payload = payloadOf(form({ locations: [...form().locations, depot, both] }));
    expect(payload.locations.map(({ id, is_pickup, is_dropoff }) => ({ id, is_pickup, is_dropoff }))).toEqual([
      { id: POINT, is_pickup: true, is_dropoff: false },
      { id: DEPOT, is_pickup: false, is_dropoff: true },
      { id: BOTH, is_pickup: true, is_dropoff: true },
    ]);
  });

  it("ignores fields the form must not set", () => {
    const payload = payloadOf(form({ created_by_tg_id: 1, client: { ...form().client, status: "blocked" } }));
    expect(payload.created_by_tg_id).toBe(42);
    expect(payload.client).not.toHaveProperty("status");
  });
});

describe("parseNewClient", () => {
  it("returns data and tariff errors together, by field path", () => {
    const result = parseNewClient(
      form({
        client: { ...form().client, ico: "" },
        contacts: [form().contacts[0], { name: "Борис", phone: "1", email: "" }],
        option: { tariffKind: "slot_table", prices: { express: "220" } },
      }),
      SLOTS,
    );
    expect(result).toEqual({
      ok: false,
      fieldErrors: { "client.ico": "required", "contacts.1.phone": "invalid", "option.prices.slot_day": "required" },
    });
  });

  it("requires a contact and an option", () => {
    expect(parseNewClient(form({ contacts: [] }), SLOTS)).toEqual({ ok: false, fieldErrors: { contacts: "required" } });
    expect(parseNewClient(form({ option: undefined }), SLOTS)).toEqual({ ok: false, fieldErrors: { option: "invalid" } });
  });

  it("does not let the tariff refer to a location that is not in the form", () => {
    expect(parseNewClient(form({ locations: [] }), SLOTS)).toEqual({
      ok: false,
      fieldErrors: { "option.pickupLocationId": "invalid" },
    });
  });

  it("does not let the tariff refer to a drop-off point", () => {
    const depot = { id: POINT, name: "Депо", address: "Brno 5", isPickup: false, isDropoff: true };
    expect(parseNewClient(form({ locations: [depot] }), SLOTS)).toEqual({
      ok: false,
      fieldErrors: { "option.pickupLocationId": "invalid" },
    });
    // Своя цена пункта приёма: её не по чему считать — тариф отклоняет реестр.
    const pricesOnly = { ...form().option, pickupLocationId: undefined };
    expect(parseNewClient(form({ locations: [depot], option: pricesOnly }), SLOTS)).toEqual({
      ok: false,
      fieldErrors: { "option.tariffKind": "invalid" },
    });
  });

  it("lets «Куда» by default be a drop-off point of the form only", () => {
    const depot = { id: DEPOT, name: "Депо", address: "Brno 5", isPickup: false, isDropoff: true };
    const locations = [...form().locations, depot];
    const toDepot = { ...form().option, deliveryLocationId: DEPOT };
    expect(payloadOf(form({ locations, option: toDepot })).option.form_defaults).toEqual({
      pickupLocationId: POINT,
      deliveryLocationId: DEPOT,
    });
    expect(parseNewClient(form({ locations, option: { ...toDepot, deliveryLocationId: POINT } }), SLOTS)).toEqual({
      ok: false,
      fieldErrors: { "option.deliveryLocationId": "invalid" },
    });
  });

  it("requires a location to be a pickup point, a drop-off point or both", () => {
    const nothing = { ...form().locations[0], isPickup: false, isDropoff: false };
    const result = parseNewClient(form({ locations: [nothing], option: { tariffKind: "flat", price: "200" } }), SLOTS);
    expect(result).toEqual({ ok: false, fieldErrors: { "locations.0.kind": "required" } });
  });

  it.each([null, undefined, "text", 5, [], { contacts: "x", locations: [null, 1], option: [] }])("survives %j", (raw) => {
    expect(parseNewClient(raw, SLOTS).ok).toBe(false);
  });
});

describe("createErrorCode", () => {
  it.each([
    ["lead_already_linked", "lead_already_linked"],
    ["lead_not_question", "lead_not_question"],
    ["lead_not_found", "not_found"],
    ["option_unavailable", "server_error"],
    ["constructor", "server_error"],
    ['new row for relation "clients" violates check constraint', "server_error"],
  ])("%s → %s", (message, code) => {
    expect(createErrorCode({ message })).toBe(code);
  });
});
