import { describe, expect, it } from "vitest";
import { initialState, newLocation, withoutLocation } from "./new-client-state";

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
});
