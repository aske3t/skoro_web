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

const form = (over: Record<string, unknown> = {}) => ({
  id: SERVICE,
  name: "  Забор ",
  option: { tariffKind: "flat", price: "150", buyoutFee: "50", buyoutLimit: "3000", deliveryLocationId: DEPOT },
  ...over,
});

describe("parseNewService", () => {
  it("reads the name and the tariff with the buyout and the default «Куда»", () => {
    expect(parseNewService(form(), SLOTS, LOCATIONS)).toEqual({
      ok: true,
      data: {
        id: SERVICE,
        name: "Забор",
        option: {
          tariffKind: "flat",
          tariffParams: { price: 150, extras: { buyoutFee: 50, buyoutLimit: 3000 } },
          formDefaults: { deliveryLocationId: DEPOT },
        },
      },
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

  it("checks the default points against the client's points of the right kind", () => {
    const swapped = { tariffKind: "flat", price: "150", pickupLocationId: DEPOT, deliveryLocationId: SHOP };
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
        form_defaults: { deliveryLocationId: DEPOT },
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
