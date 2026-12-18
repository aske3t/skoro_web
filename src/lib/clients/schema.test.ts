import { describe, expect, it } from "vitest";
import { fieldErrorsOf } from "./field-errors";
import { clientSchema, contactSchema, locationSchema } from "./schema";

const company = (over = {}) => ({
  type: "company",
  name: "Клиент А",
  ico: "27074358",
  email: "",
  phone: "",
  defaultPaymentMethod: "invoice",
  ...over,
});
const errorsOf = (schema: { safeParse: (v: unknown) => { success: boolean; error?: unknown } }, value: unknown) => {
  const result = schema.safeParse(value);
  return result.success ? null : fieldErrorsOf(result.error as never);
};

describe("clientSchema", () => {
  it("normalizes a company like the lead form does", () => {
    expect(clientSchema.parse(company({ name: "  Клиент А ", ico: "270 74 358", email: " INFO@Example.test ", phone: "0777 123 456" }))).toEqual({
      type: "company",
      name: "Клиент А",
      ico: "27074358",
      email: "info@example.test",
      phone: "+420777123456",
      defaultPaymentMethod: "invoice",
    });
  });

  it("keeps empty email and phone as null", () => {
    expect(clientSchema.parse(company())).toMatchObject({ email: null, phone: null });
  });

  it.each([
    ["", "required"],
    ["   ", "required"],
    ["123", "invalid"],
    ["27074359", "invalid"], // неверная контрольная цифра
  ])("company IČO %j → %s", (ico, code) => {
    expect(errorsOf(clientSchema, company({ ico }))).toEqual({ ico: code });
  });

  it("drops the IČO of a person", () => {
    expect(clientSchema.parse(company({ type: "person", ico: "что угодно" }))).toMatchObject({ type: "person", ico: null });
    expect(clientSchema.parse(company({ type: "person", ico: undefined }))).toMatchObject({ ico: null });
  });

  it("reports every invalid field at once", () => {
    expect(
      errorsOf(clientSchema, company({ name: "", ico: "", email: "не почта", phone: "12", defaultPaymentMethod: "card" })),
    ).toEqual({ name: "required", ico: "required", email: "invalid", phone: "invalid", defaultPaymentMethod: "invalid" });
  });

  it("rejects an unknown type and a long name", () => {
    expect(errorsOf(clientSchema, company({ type: "ngo" }))).toEqual({ type: "invalid" });
    expect(errorsOf(clientSchema, company({ name: "я".repeat(301) }))).toEqual({ name: "too_long" });
  });
});

describe("contactSchema", () => {
  it("requires a name and a phone, but not an email", () => {
    expect(contactSchema.parse({ name: "Анна", phone: "+380 50 123 45 67" })).toEqual({
      name: "Анна",
      phone: "+380501234567",
      email: null,
    });
    expect(errorsOf(contactSchema, { name: "", phone: "", email: "" })).toEqual({ name: "required", phone: "required" });
    expect(errorsOf(contactSchema, {})).toEqual({ name: "required", phone: "required" });
  });
});

describe("locationSchema", () => {
  const location = (over = {}) => ({ name: "Склад", address: "Brno 1", ...over });

  it("takes the address as plain text and keeps optional fields null", () => {
    expect(locationSchema.parse(location({ address: "  Masarykova 1, Brno ", contactName: "", note: "" }))).toEqual({
      name: "Склад",
      address: "Masarykova 1, Brno",
      contactName: null,
      contactPhone: null,
      note: null,
      isPickup: true,
      isDropoff: false,
    });
  });

  it("treats a point without a kind as a pickup point, as before drop-off points", () => {
    expect(locationSchema.parse(location())).toMatchObject({ isPickup: true, isDropoff: false });
    expect(locationSchema.parse(location({ isPickup: false, isDropoff: true }))).toMatchObject({
      isPickup: false,
      isDropoff: true,
    });
  });

  it("requires at least one kind and takes only booleans", () => {
    expect(errorsOf(locationSchema, location({ isPickup: false, isDropoff: false }))).toEqual({ kind: "required" });
    expect(errorsOf(locationSchema, location({ isDropoff: "yes" }))).toEqual({ isDropoff: "invalid" });
  });

  it("keeps the note with its line breaks and limits it", () => {
    expect(locationSchema.parse(location({ note: " Вход со двора\nЗвонить заранее " }))).toMatchObject({
      note: "Вход со двора\nЗвонить заранее",
    });
    expect(errorsOf(locationSchema, location({ note: "я".repeat(1001) }))).toEqual({ note: "too_long" });
  });

  it("checks the fields a person fills in", () => {
    expect(errorsOf(locationSchema, location({ name: "", address: "", contactPhone: "1" }))).toEqual({
      name: "required",
      address: "required",
      contactPhone: "invalid",
    });
  });
});
