import { describe, expect, it } from "vitest";
import {
  buildServicePayload,
  buildServiceUpdate,
  optionFormOf,
  parseNewService,
  parseServiceEdit,
  serviceErrorCode,
  serviceEditView,
} from "./service";

const CLIENT = "00000000-0000-4000-8000-000000000001";
const SERVICE = "00000000-0000-4000-8000-000000000002";
const SHOP = "00000000-0000-4000-8000-000000000003";
const DEPOT = "00000000-0000-4000-8000-000000000004";
const SLOTS = ["express", "slot_day"];
const LOCATIONS = [
  { id: SHOP, isPickup: true, isDropoff: false },
  { id: DEPOT, isPickup: false, isDropoff: true },
];

// «Забор»: магазин — точка забора клиента, а в этой услуге — «Куда» (P-59).
const form = (over: Record<string, unknown> = {}) => ({
  id: SERVICE,
  name: "  Забор ",
  points: { pickup: [], delivery: [SHOP] },
  option: { tariffKind: "flat", price: "150", buyoutFee: "50", buyoutLimit: "3000", deliveryLocationId: SHOP },
  ...over,
});

describe("parseNewService", () => {
  it("reads the name, the point roles and the tariff with the buyout and the default «Куда»", () => {
    expect(parseNewService(form(), SLOTS, LOCATIONS)).toEqual({
      ok: true,
      data: {
        id: SERVICE,
        name: "Забор",
        formKind: "city_delivery",
        option: {
          tariffKind: "flat",
          tariffParams: { price: 150, extras: { buyoutFee: 50, buyoutLimit: 3000 } },
          formDefaults: { deliveryLocationId: SHOP, points: { pickup: [], delivery: [SHOP] } },
        },
      },
    });
  });

  it("takes the roles without repeats and allows a service with no points", () => {
    const both = parseNewService(form({ points: { pickup: [DEPOT, DEPOT], delivery: [SHOP, DEPOT] } }), SLOTS, LOCATIONS);
    expect(both).toMatchObject({ ok: true, data: { option: { formDefaults: { points: { pickup: [DEPOT], delivery: [SHOP, DEPOT] } } } } });

    const none = parseNewService(form({ points: undefined, option: { tariffKind: "flat", price: "150" } }), SLOTS, LOCATIONS);
    expect(none).toMatchObject({ ok: true, data: { option: { formDefaults: { points: { pickup: [], delivery: [] } } } } });
  });

  it("refuses a role for a point that is not the client's enabled point", () => {
    const other = "00000000-0000-4000-8000-000000000009";
    expect(parseNewService(form({ points: { pickup: [other], delivery: [] }, option: { tariffKind: "flat", price: "1" } }), SLOTS, LOCATIONS)).toEqual({
      ok: false,
      fieldErrors: { points: "invalid" },
    });
  });

  it("returns name and tariff errors together, by field path", () => {
    expect(parseNewService(form({ name: " ", option: { tariffKind: "flat", price: "" } }), SLOTS, LOCATIONS)).toEqual({
      ok: false,
      fieldErrors: { name: "required", "option.price": "required" },
    });
    expect(parseNewService(form({ name: "x".repeat(201) }), SLOTS, LOCATIONS)).toMatchObject({
      fieldErrors: { name: "too_long" },
    });
  });

  it("checks the default points and the point prices against the roles in this service, not the point kinds", () => {
    const swapped = { tariffKind: "flat", price: "150", pickupLocationId: SHOP, deliveryLocationId: DEPOT };
    expect(parseNewService(form({ option: swapped }), SLOTS, LOCATIONS)).toEqual({
      ok: false,
      fieldErrors: { "option.pickupLocationId": "invalid", "option.deliveryLocationId": "invalid" },
    });
  });

  it.each([null, "text", {}, { id: "x", name: "Забор", option: {} }])("rejects %j", (raw) => {
    expect(parseNewService(raw, SLOTS, LOCATIONS).ok).toBe(false);
  });
});

describe("buildServicePayload", () => {
  it("matches the keys admin_add_client_service reads, on the city delivery form", () => {
    const parsed = parseNewService(form(), SLOTS, LOCATIONS);
    if (!parsed.ok) throw new Error("expected a valid form");
    expect(buildServicePayload(CLIENT, parsed.data, { telegramId: 42 })).toEqual({
      client_id: CLIENT,
      service: { id: SERVICE, name: "Забор", form_kind: "city_delivery" },
      option: {
        tariff_kind: "flat",
        tariff_params: { price: 150, extras: { buyoutFee: 50, buyoutLimit: 3000 } },
        form_defaults: { deliveryLocationId: SHOP, points: { pickup: [], delivery: [SHOP] } },
      },
      created_by_tg_id: 42,
    });
  });
});

describe("serviceErrorCode", () => {
  it("maps a missing client and hides the rest", () => {
    expect(serviceErrorCode({ message: "client_not_found" })).toBe("not_found");
    expect(serviceErrorCode({ message: "duplicate key value" })).toBe("server_error");
  });
});

const UPDATED_AT = "2026-12-22T10:00:00.123456+00:00";
// Форма правки — та же, что у «➕ Услуга», без `id` и с временем загрузки.
const edit = (over: Record<string, unknown> = {}) => ({ ...form(over), id: undefined, updatedAt: UPDATED_AT });

describe("parseServiceEdit", () => {
  it("reads a service with its own point roles, as «➕ Услуга» does", () => {
    expect(parseServiceEdit(edit(), SLOTS, LOCATIONS, true)).toEqual({
      ok: true,
      updatedAt: UPDATED_AT,
      data: {
        name: "Забор",
        option: {
          tariffKind: "flat",
          tariffParams: { price: 150, extras: { buyoutFee: 50, buyoutLimit: 3000 } },
          formDefaults: { deliveryLocationId: SHOP, points: { pickup: [], delivery: [SHOP] } },
        },
      },
    });
  });

  it("checks a service without roles against the point kinds and does not give it roles", () => {
    const option = { tariffKind: "slot_table", prices: { express: "200", slot_day: "150" }, pickupLocationId: SHOP, deliveryLocationId: DEPOT };
    expect(parseServiceEdit(edit({ points: { pickup: [DEPOT], delivery: [] }, option }), SLOTS, LOCATIONS, false)).toEqual({
      ok: true,
      updatedAt: UPDATED_AT,
      data: {
        name: "Забор",
        option: {
          tariffKind: "slot_table",
          tariffParams: { default: { express: 200, slot_day: 150 } },
          formDefaults: { pickupLocationId: SHOP, deliveryLocationId: DEPOT },
        },
      },
    });
    const wrong = { ...option, pickupLocationId: DEPOT };
    expect(parseServiceEdit(edit({ option: wrong }), SLOTS, LOCATIONS, false)).toEqual({
      ok: false,
      code: "validation",
      fieldErrors: { "option.pickupLocationId": "invalid" },
    });
  });

  it("refuses a form without the load time", () => {
    expect(parseServiceEdit({ ...edit(), updatedAt: undefined }, SLOTS, LOCATIONS, true)).toEqual({ ok: false, code: "conflict" });
  });

  it("returns field errors together", () => {
    expect(parseServiceEdit(edit({ name: "", points: { pickup: ["x"], delivery: [] } }), SLOTS, LOCATIONS, true)).toMatchObject({
      ok: false,
      code: "validation",
      fieldErrors: { name: "required", points: "invalid" },
    });
  });
});

describe("buildServiceUpdate", () => {
  const data = {
    name: "Забор",
    option: {
      tariffKind: "flat" as const,
      tariffParams: { price: 150 },
      formDefaults: { deliveryLocationId: SHOP, points: { pickup: [], delivery: [SHOP] } },
    },
  };

  it("writes the columns of client_options and keeps a default address set through SQL", () => {
    expect(buildServiceUpdate(data, { catalogName: "Забор старый", formDefaults: { pickupAddress: "Brno 1", pickupLocationId: DEPOT } }, { telegramId: 100 })).toEqual({
      custom_name: "Забор",
      tariff_kind: "flat",
      tariff_params: { price: 150 },
      form_defaults: { pickupAddress: "Brno 1", deliveryLocationId: SHOP, points: { pickup: [], delivery: [SHOP] } },
      updated_by_tg_id: 100,
    });
  });

  it("stores no own name when it is the catalog name", () => {
    expect(buildServiceUpdate(data, { catalogName: "Забор", formDefaults: {} }, { telegramId: 100 }).custom_name).toBeNull();
  });
});

describe("optionFormOf", () => {
  it("fills the tariff fields from a price table with point prices and a buyout", () => {
    const params = { default: { express: 200, slot_day: 150.5 }, byLocation: { [SHOP]: { express: 180 } }, extras: { buyoutFee: 50, buyoutLimit: 3000 } };
    expect(optionFormOf("slot_table", params, { pickupLocationId: SHOP, points: { pickup: [SHOP], delivery: [] } })).toEqual({
      tariffKind: "slot_table",
      price: "",
      prices: { express: "200", slot_day: "150,5" },
      locationPrices: { [SHOP]: { express: "180" } },
      pickupLocationId: SHOP,
      deliveryLocationId: "",
      buyoutFee: "50",
      buyoutLimit: "3000",
    });
  });

  it("fills a flat price and survives broken settings", () => {
    expect(optionFormOf("flat", { price: 150 }, { deliveryLocationId: DEPOT })).toMatchObject({
      tariffKind: "flat",
      price: "150",
      prices: {},
      deliveryLocationId: DEPOT,
    });
    expect(optionFormOf("секрет", "x", null)).toMatchObject({ tariffKind: "slot_table", prices: {}, pickupLocationId: "" });
  });
});

describe("serviceEditView", () => {
  const row = {
    id: SERVICE,
    name: "Забор",
    catalogName: "Забор",
    active: true,
    updatedAt: UPDATED_AT,
    formKind: "city_delivery",
    tariffKind: "flat",
    tariffParams: { price: 150 },
    formDefaults: { points: { pickup: [], delivery: [SHOP] } },
    clientName: "Клиент А",
    locations: [{ id: SHOP, name: "Магазин", isPickup: true, isDropoff: false, active: true }],
  };
  const slots = [{ slug: "express", label: "Экспресс", basePrice: 200 }];

  it("gives the form the service as it is, with its roles", () => {
    expect(serviceEditView(row, slots)).toEqual({
      clientName: "Клиент А",
      service: {
        id: SERVICE,
        name: "Забор",
        formKind: "city_delivery",
        active: true,
        updatedAt: UPDATED_AT,
        hasRoles: true,
        tariffValid: true,
      },
      form: {
        formKind: "city_delivery",
        name: "Забор",
        points: { pickup: [], delivery: [SHOP] },
        option: optionFormOf("flat", { price: 150 }, row.formDefaults),
      },
      locations: row.locations,
      slots,
    });
  });

  it("tells a service without roles and a broken tariff", () => {
    const view = serviceEditView({ ...row, formDefaults: {}, tariffKind: "slot_table", tariffParams: { default: { night: 1 } } }, slots);
    expect(view.service).toMatchObject({ hasRoles: false, tariffValid: false });
    expect(view.form.points).toEqual({ pickup: [], delivery: [] });
  });
});

describe("a task service: the manager sets the price (P-62)", () => {
  const QUOTE = { tariffKind: "quote", tariffParams: {}, formDefaults: {} };
  // Поля тарифа и роли у «Задачи» не читаются: форма их не показывает, а битые значения не мешают.
  const task = (over: Record<string, unknown> = {}) => ({
    id: SERVICE,
    name: " Задача ",
    formKind: "task",
    points: "broken",
    option: { tariffKind: "slot_table", prices: { night: "x" } },
    ...over,
  });

  it("takes the name only and a negotiated tariff", () => {
    expect(parseNewService(task(), SLOTS, LOCATIONS)).toEqual({
      ok: true,
      data: { id: SERVICE, name: "Задача", formKind: "task", option: QUOTE },
    });
  });

  it("keeps the city delivery form by default and refuses an unknown form", () => {
    const parsed = parseNewService(form(), SLOTS, LOCATIONS);
    expect(parsed.ok && parsed.data.formKind).toBe("city_delivery");
    expect(parseNewService(form({ formKind: "lead" }), SLOTS, LOCATIONS)).toEqual({
      ok: false,
      fieldErrors: { formKind: "invalid" },
    });
  });

  it("still needs a name", () => {
    expect(parseNewService(task({ name: " " }), SLOTS, LOCATIONS)).toEqual({ ok: false, fieldErrors: { name: "required" } });
  });

  it("is created on the task form with the negotiated tariff", () => {
    const parsed = parseNewService(task(), SLOTS, LOCATIONS);
    if (!parsed.ok) throw new Error("expected a valid form");
    expect(buildServicePayload(CLIENT, parsed.data, { telegramId: 42 })).toEqual({
      client_id: CLIENT,
      service: { id: SERVICE, name: "Задача", form_kind: "task" },
      option: { tariff_kind: "quote", tariff_params: {}, form_defaults: {} },
      created_by_tg_id: 42,
    });
  });

  it("edits only the name of a task service", () => {
    const raw = { name: "Мелкие задачи", updatedAt: UPDATED_AT, points: "broken", option: { tariffKind: "x" } };
    expect(parseServiceEdit(raw, SLOTS, LOCATIONS, false, "task")).toEqual({
      ok: true,
      updatedAt: UPDATED_AT,
      data: { name: "Мелкие задачи", option: QUOTE },
    });
    expect(parseServiceEdit({ ...raw, name: "" }, SLOTS, LOCATIONS, false, "task")).toEqual({
      ok: false,
      code: "validation",
      fieldErrors: { name: "required" },
    });
  });

  it("tells the edit form the kind of the form", () => {
    const view = serviceEditView(
      {
        id: SERVICE,
        name: "Задача",
        catalogName: "Задача",
        formKind: "task",
        active: true,
        updatedAt: UPDATED_AT,
        tariffKind: "quote",
        tariffParams: {},
        formDefaults: {},
        clientName: "Клиент А",
        locations: [],
      },
      [],
    );
    expect(view.service).toMatchObject({ formKind: "task", tariffValid: true });
    expect(view.form.formKind).toBe("task");
  });
});
