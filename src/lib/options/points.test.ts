import { describe, expect, it } from "vitest";
import { applyPointRoles, pointRolesOf } from "./points";

const SHOP = "11111111-1111-4111-8111-111111111111";
const DEPOT = "22222222-2222-4222-8222-222222222222";
const OFFICE = "33333333-3333-4333-8333-333333333333";
const LOCATIONS = [
  { id: SHOP, name: "Магазин", isPickup: true, isDropoff: false },
  { id: DEPOT, name: "Депо", isPickup: false, isDropoff: true },
  { id: OFFICE, name: "Офис", isPickup: true, isDropoff: true },
];

describe("applyPointRoles (P-59)", () => {
  it("keeps the point kinds of a service without its own roles", () => {
    expect(applyPointRoles({}, LOCATIONS)).toEqual(LOCATIONS);
    expect(applyPointRoles({ pickupLocationId: SHOP }, LOCATIONS)).toEqual(LOCATIONS);
    expect(applyPointRoles(null, LOCATIONS)).toEqual(LOCATIONS);
  });

  it("gives each point the role it has in this service and drops the rest", () => {
    // «Забор»: магазин, который в развозе — «Откуда», здесь — «Куда».
    const roles = { points: { pickup: [], delivery: [SHOP] } };
    expect(applyPointRoles(roles, LOCATIONS)).toEqual([{ id: SHOP, name: "Магазин", isPickup: false, isDropoff: true }]);
  });

  it("lets a point be both", () => {
    const roles = { points: { pickup: [DEPOT], delivery: [DEPOT, SHOP] } };
    expect(applyPointRoles(roles, LOCATIONS)).toEqual([
      { id: SHOP, name: "Магазин", isPickup: false, isDropoff: true },
      { id: DEPOT, name: "Депо", isPickup: true, isDropoff: true },
    ]);
  });

  it("offers no point at all when the roles cannot be read", () => {
    expect(applyPointRoles({ points: { pickup: "all" } }, LOCATIONS)).toEqual([]);
    expect(applyPointRoles({ points: null }, LOCATIONS)).toEqual([]);
  });
});

describe("pointRolesOf", () => {
  it("reads the roles or null", () => {
    expect(pointRolesOf({ points: { pickup: [SHOP], delivery: [] } })).toEqual({ pickup: [SHOP], delivery: [] });
    expect(pointRolesOf({ pickupLocationId: SHOP })).toBeNull();
    expect(pointRolesOf("text")).toBeNull();
  });
});
