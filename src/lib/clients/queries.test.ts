import { describe, expect, it } from "vitest";
import { argsOf, fakeSupabase, hasCall, ok } from "@/test-utils/fake-supabase";
import { loadClientCard } from "./queries";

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
    { id: "c1", name: "Анна", phone: null, email: "a@example.com", status: "active", telegram_user_id: 555000111 },
    { id: "c2", name: "Борис", phone: null, email: null, status: "blocked", telegram_user_id: null },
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
    });
    expect(card?.options[0]).toEqual({
      id: "o1",
      name: "Доставка по городу",
      active: true,
      pickup: "Магазин",
      tariff: {
        valid: true,
        lines: [
          { label: "День", price: 120, base: false },
          { label: "Вечер", price: 200, base: true },
        ],
        byLocation: [{ location: "Магазин", lines: [{ label: "Вечер", price: 180, base: false }] }],
      },
    });
  });

  it("marks a broken tariff and hides an unknown pickup location", async () => {
    const { db } = fakeSupabase([ok(ROW), ok(SLOTS)]);
    expect((await loadClientCard(db, CLIENT_ID))?.options[1]).toMatchObject({
      name: "Своё название",
      tariff: { valid: false },
      pickup: null,
    });
  });

  it("keeps the Telegram id on the server and never asks for the invite hash", async () => {
    const { db, queries } = fakeSupabase([ok(ROW), ok(SLOTS)]);
    const json = JSON.stringify(await loadClientCard(db, CLIENT_ID));
    expect(json).not.toContain("555000111");
    expect(json).not.toContain("telegram_user_id");

    const columns = String(argsOf(queries[0], "select")?.[0]);
    expect(columns).not.toContain("invite");
    expect(columns).not.toContain("*");
  });

  it("returns null for an unknown client", async () => {
    const { db } = fakeSupabase([ok(null), ok(SLOTS)]);
    expect(await loadClientCard(db, CLIENT_ID)).toBeNull();
  });
});
