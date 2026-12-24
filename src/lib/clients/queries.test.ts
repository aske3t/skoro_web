import { describe, expect, it } from "vitest";
import { argsOf, fakeSupabase, hasCall, ok } from "@/test-utils/fake-supabase";
import { loadClientCard, loadLocationEdit, loadServiceRow } from "./queries";

const CLIENT_ID = "11111111-1111-4111-8111-111111111111";
const SHOP = "33333333-3333-4333-8333-333333333333";
const SLOTS = [
  { slug: "day", label: "День", base_price: 150 },
  { slug: "evening", label: "Вечер", base_price: 200 },
];
const ROW = {
  id: CLIENT_ID,
  name: "Клиент А",
  type: "company",
  ico: "12345678",
  email: null,
  phone: "+420111222333",
  default_payment_method: "invoice",
  status: "active",
  client_contacts: [
    { id: "c1", name: "Анна", phone: null, email: "a@example.com", status: "active", telegram_user_id: 555000111, invite_expires_at: null },
    { id: "c2", name: "Борис", phone: null, email: null, status: "blocked", telegram_user_id: null, invite_expires_at: null },
  ],
  client_locations: [
    {
      id: SHOP,
      name: "Магазин",
      address: "Адрес 1",
      contact_name: null,
      contact_phone: null,
      note: "Вход со двора",
      active: false,
      is_pickup: false,
      is_dropoff: true,
      updated_at: "2026-12-21T10:00:00.123456+00:00",
    },
  ],
  client_options: [
    {
      id: "o1",
      custom_name: null,
      active: true,
      tariff_kind: "slot_table",
      tariff_params: { default: { day: 120 }, byLocation: { [SHOP]: { evening: 180 } } },
      form_defaults: { pickupLocationId: SHOP },
      updated_at: "2026-12-22T09:00:00+00:00",
      service_options: { name: "Доставка по городу" },
    },
    {
      id: "o2",
      custom_name: "Своё название",
      active: false,
      tariff_kind: "slot_table",
      tariff_params: { default: { night: 1 } },
      form_defaults: { pickupLocationId: "чужая" },
      service_options: { name: "Доставка по городу" },
    },
  ],
};

describe("loadClientCard", () => {
  it("builds the card", async () => {
    const { db, queries } = fakeSupabase([ok(ROW), ok(SLOTS)]);
    const card = await loadClientCard(db, CLIENT_ID);

    expect(hasCall(queries[0], "eq", "id", CLIENT_ID)).toBe(true);
    expect(card?.contacts.map((c) => [c.name, c.telegramLinked])).toEqual([["Анна", true], ["Борис", false]]);
    expect(card?.locations[0]).toMatchObject({
      name: "Магазин",
      note: "Вход со двора",
      active: false,
      isPickup: false,
      isDropoff: true,
      // Время правки — для «Отключить / Включить»: чужая правка между ними даёт `conflict`.
      updatedAt: "2026-12-21T10:00:00.123456+00:00",
    });
    expect(card?.options[0]).toEqual({
      id: "o1",
      name: "Доставка по городу",
      active: true,
      pickup: "Магазин",
      delivery: null,
      points: null,
      updatedAt: "2026-12-22T09:00:00+00:00",
      tariff: {
        valid: true,
        lines: [
          { label: "День", price: 120, base: false },
          { label: "Вечер", price: 200, base: true },
        ],
        byLocation: [{ location: "Магазин", lines: [{ label: "Вечер", price: 180, base: false }] }],
        buyout: null,
      },
    });
  });

  it("names the points of a service by their roles in it (P-59)", async () => {
    const option = { ...ROW.client_options[0], form_defaults: { points: { pickup: [], delivery: [SHOP, "99999999-9999-4999-8999-999999999999"] } } };
    const { db } = fakeSupabase([ok({ ...ROW, client_options: [option] }), ok(SLOTS)]);
    expect((await loadClientCard(db, CLIENT_ID))?.options[0].points).toEqual({ pickup: [], delivery: ["Магазин"] });
  });

  it("names the default «Куда» of a pickup service and hides an unknown one", async () => {
    const option = (deliveryLocationId: string) => ({
      ...ROW.client_options[0],
      form_defaults: { deliveryLocationId },
    });
    const { db } = fakeSupabase([ok({ ...ROW, client_options: [option(SHOP), option("чужая")] }), ok(SLOTS)]);
    const card = await loadClientCard(db, CLIENT_ID);
    expect(card?.options.map((o) => [o.pickup, o.delivery])).toEqual([
      [null, "Магазин"],
      [null, null],
    ]);
  });

  it("marks a broken tariff and hides an unknown pickup location", async () => {
    const { db } = fakeSupabase([ok(ROW), ok(SLOTS)]);
    expect((await loadClientCard(db, CLIENT_ID))?.options[1]).toMatchObject({
      name: "Своё название",
      tariff: { valid: false },
      pickup: null,
    });
  });

  it("shows only an unexpired invite of a contact without Telegram", async () => {
    const NOW = new Date("2026-12-20T12:00:00Z");
    const contact = (telegram_user_id: number | null, invite_expires_at: string | null) => ({
      id: "c", name: "В", phone: null, email: null, status: "active", telegram_user_id, invite_expires_at,
    });
    const row = {
      ...ROW,
      client_contacts: [
        contact(null, "2026-12-27T12:00:00.000Z"),
        contact(null, "2026-12-20T12:00:00.000Z"),
        contact(555000111, "2026-12-27T12:00:00.000Z"),
      ],
    };
    const { db } = fakeSupabase([ok(row), ok(SLOTS)]);
    const card = await loadClientCard(db, CLIENT_ID, NOW);
    expect(card?.contacts.map((c) => c.inviteExpiresAt)).toEqual(["2026-12-27T12:00:00.000Z", null, null]);
  });

  it("keeps the Telegram id on the server and never asks for the invite hash", async () => {
    const { db, queries } = fakeSupabase([ok(ROW), ok(SLOTS)]);
    const json = JSON.stringify(await loadClientCard(db, CLIENT_ID));
    expect(json).not.toContain("555000111");
    expect(json).not.toContain("telegram_user_id");

    const columns = String(argsOf(queries[0], "select")?.[0]);
    expect(columns).not.toContain("invite_token_hash");
    expect(columns).not.toContain("*");
  });

  it("returns null for an unknown client", async () => {
    const { db } = fakeSupabase([ok(null), ok(SLOTS)]);
    expect(await loadClientCard(db, CLIENT_ID)).toBeNull();
  });
});

describe("loadLocationEdit", () => {
  const LOCATION_ROW = {
    ...ROW.client_locations[0],
    is_pickup: true,
    clients: { name: "Клиент А", client_options: ROW.client_options },
  };

  it("gives the point with its load time and what unchecking a kind would remove", async () => {
    const { db, queries } = fakeSupabase([ok(LOCATION_ROW)]);
    expect(await loadLocationEdit(db, CLIENT_ID, SHOP)).toEqual({
      clientName: "Клиент А",
      location: {
        id: SHOP,
        name: "Магазин",
        address: "Адрес 1",
        contactName: null,
        contactPhone: null,
        note: "Вход со двора",
        active: false,
        isPickup: true,
        isDropoff: true,
        updatedAt: "2026-12-21T10:00:00.123456+00:00",
      },
      refs: { pickup: [{ name: "Доставка по городу", price: true, byDefault: true }], delivery: [] },
    });
    expect(hasCall(queries[0], "eq", "id", SHOP)).toBe(true);
    expect(hasCall(queries[0], "eq", "client_id", CLIENT_ID)).toBe(true);
  });

  it("returns null when the point is not this client's", async () => {
    const { db } = fakeSupabase([ok(null)]);
    expect(await loadLocationEdit(db, CLIENT_ID, SHOP)).toBeNull();
  });
});

describe("loadServiceRow", () => {
  const OPTION_ID = "44444444-4444-4444-8444-444444444444";
  const optionRow = {
    id: OPTION_ID,
    custom_name: "Забор",
    active: true,
    updated_at: "2026-12-22T09:00:00+00:00",
    tariff_kind: "flat",
    tariff_params: { price: 150 },
    form_defaults: { points: { pickup: [], delivery: [SHOP] } },
    service_options: { name: "Забор старый", form_kind: "city_delivery" },
    clients: { name: "Клиент А" },
  };
  const locations = [{ id: SHOP, name: "Магазин", is_pickup: true, is_dropoff: false, active: false }];

  it("reads the service of this client with all its points, disabled ones too", async () => {
    const { db, queries } = fakeSupabase([ok(optionRow), ok(locations)]);
    expect(await loadServiceRow(db, CLIENT_ID, OPTION_ID)).toEqual({
      id: OPTION_ID,
      name: "Забор",
      catalogName: "Забор старый",
      formKind: "city_delivery",
      active: true,
      updatedAt: "2026-12-22T09:00:00+00:00",
      tariffKind: "flat",
      tariffParams: { price: 150 },
      formDefaults: { points: { pickup: [], delivery: [SHOP] } },
      clientName: "Клиент А",
      locations: [{ id: SHOP, name: "Магазин", isPickup: true, isDropoff: false, active: false }],
    });
    expect(hasCall(queries[0], "eq", "id", OPTION_ID)).toBe(true);
    expect(hasCall(queries[0], "eq", "client_id", CLIENT_ID)).toBe(true);
    expect(hasCall(queries[1], "eq", "client_id", CLIENT_ID)).toBe(true);
  });

  it("returns null for a service that is not this client's", async () => {
    const { db } = fakeSupabase([ok(null), ok(locations)]);
    expect(await loadServiceRow(db, CLIENT_ID, OPTION_ID)).toBeNull();
  });
});
