import { describe, expect, it } from "vitest";
import { emptyOption } from "./new-client-state";
import { initialServiceState, withPointRole, withRoles } from "./service-state";

const SHOP = "shop";
const DEPOT = "depot";

describe("service form state (P-59)", () => {
  it("starts with no point in the service", () => {
    expect(initialServiceState()).toMatchObject({ name: "", points: { pickup: [], delivery: [] }, option: emptyOption() });
  });

  it("adds and removes a role without repeats", () => {
    const state = withPointRole(withPointRole(initialServiceState(), SHOP, "delivery", true), SHOP, "delivery", true);
    expect(state.points).toEqual({ pickup: [], delivery: [SHOP] });
    expect(withPointRole(state, SHOP, "delivery", false).points).toEqual({ pickup: [], delivery: [] });
  });

  it("drops the prices and the default of a point that stops being «Откуда» here", () => {
    let state = withPointRole(withPointRole(initialServiceState(), SHOP, "pickup", true), DEPOT, "pickup", true);
    state = {
      ...state,
      option: { ...state.option, pickupLocationId: SHOP, locationPrices: { [SHOP]: { day: "1" }, [DEPOT]: { day: "2" } } },
    };
    const next = withPointRole(state, SHOP, "pickup", false);
    expect(next.option).toMatchObject({ pickupLocationId: "", locationPrices: { [DEPOT]: { day: "2" } } });
    expect(next.option.locationPrices).not.toHaveProperty(SHOP);
  });

  it("drops the default «Куда» of a point that stops being «Куда» here", () => {
    const state = withPointRole(initialServiceState(), DEPOT, "delivery", true);
    const chosen = { ...state, option: { ...state.option, deliveryLocationId: DEPOT } };
    expect(withPointRole(chosen, DEPOT, "delivery", false).option.deliveryLocationId).toBe("");
  });

  it("gives the tariff fields the points with the roles of this service", () => {
    const state = withPointRole(initialServiceState(), SHOP, "delivery", true);
    const locations = [
      { id: SHOP, name: "Магазин", isPickup: true, isDropoff: false },
      { id: DEPOT, name: "Депо", isPickup: false, isDropoff: true },
    ];
    expect(withRoles(locations, state.points)).toEqual([
      { id: SHOP, name: "Магазин", isPickup: false, isDropoff: true },
      { id: DEPOT, name: "Депо", isPickup: false, isDropoff: false },
    ]);
  });
});
