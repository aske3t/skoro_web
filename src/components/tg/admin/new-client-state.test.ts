import { describe, expect, it } from "vitest";
import { initialState, newLocation, withLocationKind, withoutLocation } from "./new-client-state";

describe("new client form state", () => {
  it("prefills only the first contact from a lead", () => {
    const state = initialState({ id: "lead", number: 7, name: "Пётр", email: "p@example.com", phone: "+420777000111", message: "Текст" });
    expect(state.leadId).toBe("lead");
    expect(state.contacts).toMatchObject([{ name: "Пётр", phone: "+420 777 000 111", email: "p@example.com" }]);
    expect(state.client).toMatchObject({ name: "", phone: "", email: "" });
    expect(JSON.stringify(state)).not.toContain("Текст");
  });

  it("removes a location together with its prices and default pickup", () => {
    const a = newLocation();
    const b = newLocation();
    const state = initialState(null);
    const filled = {
      ...state,
      locations: [a, b],
      option: { ...state.option, pickupLocationId: a.id, locationPrices: { [a.id]: { day: "1" }, [b.id]: { day: "2" } } },
    };
    expect(withoutLocation(filled, a.id)).toMatchObject({
      locations: [b],
      option: { pickupLocationId: "", locationPrices: { [b.id]: { day: "2" } } },
    });
    expect(withoutLocation(filled, a.id).option.locationPrices).not.toHaveProperty(a.id);
    expect(withoutLocation(filled, b.id).option.pickupLocationId).toBe(a.id);
  });

  it("starts the tariff without a buyout and without a default «Куда»", () => {
    expect(initialState(null).option).toMatchObject({ buyoutFee: "", buyoutLimit: "", deliveryLocationId: "" });
  });

  it("starts a new location as a pickup point", () => {
    expect(newLocation()).toMatchObject({ isPickup: true, isDropoff: false });
  });

  it("drops the prices and default pickup of a point that stops being a pickup point", () => {
    const a = newLocation();
    const b = newLocation();
    const state = initialState(null);
    const filled = {
      ...state,
      locations: [a, b],
      option: { ...state.option, pickupLocationId: a.id, locationPrices: { [a.id]: { day: "1" }, [b.id]: { day: "2" } } },
    };

    const depot = withLocationKind(filled, a.id, { isPickup: false, isDropoff: true });
    expect(depot.locations[0]).toMatchObject({ id: a.id, isPickup: false, isDropoff: true });
    expect(depot.locations[1]).toBe(b);
    expect(depot.option).toMatchObject({ pickupLocationId: "", locationPrices: { [b.id]: { day: "2" } } });
    expect(depot.option.locationPrices).not.toHaveProperty(a.id);

    // Пункт приёма, который остаётся и точкой забора, сохраняет свои цены.
    const both = withLocationKind(filled, a.id, { isDropoff: true });
    expect(both.locations[0]).toMatchObject({ isPickup: true, isDropoff: true });
    expect(both.option).toBe(filled.option);
  });
});
