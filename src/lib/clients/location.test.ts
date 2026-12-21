import { describe, expect, it } from "vitest";
import {
  buildNewLocationRow,
  buildUpdateLocationPayload,
  locationErrorCode,
  locationRefs,
  parseLocationEdit,
  parseNewLocation,
} from "./location";

const POINT = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";
const CLIENT_ID = "11111111-1111-4111-8111-111111111111";
const UPDATED_AT = "2026-12-21T10:00:00.123456+00:00";
const ADMIN = { telegramId: 100, name: "Анна" };

const fields = (over: Record<string, unknown> = {}) => ({
  name: " Склад ",
  address: "Skladová 1, Brno",
  contactName: "",
  contactPhone: "777 000 111",
  note: "",
  isPickup: true,
  isDropoff: false,
  ...over,
});

describe("parseNewLocation", () => {
  it("takes the point with the id the form gave", () => {
    expect(parseNewLocation({ id: POINT, ...fields() })).toEqual({
      ok: true,
      data: {
        id: POINT,
        name: "Склад",
        address: "Skladová 1, Brno",
        contactName: null,
        contactPhone: "+420777000111",
        note: null,
        isPickup: true,
        isDropoff: false,
      },
    });
  });

  it("returns field errors, the kind included", () => {
    expect(parseNewLocation({ id: "x", ...fields({ name: "", isPickup: false }) })).toEqual({
      ok: false,
      fieldErrors: { id: "invalid", name: "required", kind: "required" },
    });
  });
});

describe("parseLocationEdit", () => {
  it("keeps when the row was loaded, for the conflict check", () => {
    const parsed = parseLocationEdit({ ...fields({ isDropoff: true }), updatedAt: UPDATED_AT });
    expect(parsed).toMatchObject({ ok: true, data: { name: "Склад", isDropoff: true }, updatedAt: UPDATED_AT });
  });

  it("refuses a form without the load time", () => {
    expect(parseLocationEdit(fields())).toEqual({ ok: false, code: "conflict" });
    expect(parseLocationEdit({ ...fields(), updatedAt: "вчера" })).toEqual({ ok: false, code: "conflict" });
  });

  it("returns field errors", () => {
    expect(parseLocationEdit({ ...fields({ address: "" }), updatedAt: UPDATED_AT })).toEqual({
      ok: false,
      code: "validation",
      fieldErrors: { address: "required" },
    });
  });
});

describe("payloads", () => {
  const data = {
    name: "Склад",
    address: "Skladová 1, Brno",
    contactName: null,
    contactPhone: "+420777000111",
    note: "Звонить",
    isPickup: false,
    isDropoff: true,
  };

  it("builds the argument of admin_update_location with column names", () => {
    expect(buildUpdateLocationPayload(CLIENT_ID, POINT, UPDATED_AT, data, ADMIN)).toEqual({
      client_id: CLIENT_ID,
      location_id: POINT,
      updated_at: UPDATED_AT,
      location: {
        name: "Склад",
        address: "Skladová 1, Brno",
        contact_name: null,
        contact_phone: "+420777000111",
        note: "Звонить",
        is_pickup: false,
        is_dropoff: true,
      },
      updated_by_tg_id: 100,
    });
  });

  it("builds a new row of the client", () => {
    expect(buildNewLocationRow(CLIENT_ID, { id: POINT, ...data }, ADMIN)).toEqual({
      id: POINT,
      client_id: CLIENT_ID,
      name: "Склад",
      address: "Skladová 1, Brno",
      contact_name: null,
      contact_phone: "+420777000111",
      note: "Звонить",
      is_pickup: false,
      is_dropoff: true,
      updated_by_tg_id: 100,
    });
  });
});

describe("locationErrorCode", () => {
  it("knows the errors of the function", () => {
    expect(locationErrorCode({ message: "conflict" })).toBe("conflict");
    expect(locationErrorCode({ message: "location_not_found" })).toBe("not_found");
    expect(locationErrorCode({ message: "value too long" })).toBe("server_error");
  });
});

describe("locationRefs", () => {
  const option = (name: string, tariffParams: unknown, formDefaults: unknown) => ({ name, tariffParams, formDefaults });

  it("names the services where unchecking a kind removes a price or a default", () => {
    const refs = locationRefs(
      [
        option("Доставка по городу", { default: {}, byLocation: { [POINT]: { day: 120 } } }, { pickupLocationId: POINT }),
        option("Своз", { price: 100 }, { deliveryLocationId: POINT }),
        option("Чужая точка", { default: {}, byLocation: { [OTHER]: { day: 90 } } }, { pickupLocationId: OTHER }),
      ],
      POINT,
    );
    expect(refs).toEqual({
      pickup: [{ name: "Доставка по городу", price: true, byDefault: true }],
      delivery: ["Своз"],
    });
  });

  it("leaves out services with their own point roles: unchecking does not touch them", () => {
    const roles = { points: { pickup: [POINT], delivery: [] }, pickupLocationId: POINT };
    const refs = locationRefs([option("Забор", { default: {}, byLocation: { [POINT]: { day: 90 } } }, roles)], POINT);
    expect(refs).toEqual({ pickup: [], delivery: [] });
  });

  it("does not break on odd settings", () => {
    expect(locationRefs([option("Битая", null, null), option("Строка", "x", [])], POINT)).toEqual({ pickup: [], delivery: [] });
  });
});
