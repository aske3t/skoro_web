import { describe, expect, it } from "vitest";
import { buildServicePayload, parseNewService, serviceErrorCode } from "./service";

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
