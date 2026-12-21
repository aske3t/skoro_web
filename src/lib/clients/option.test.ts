import { describe, expect, it } from "vitest";
import { quoteTariff } from "../pricing/tariffs";
import { parseOption, type OptionInput } from "./option";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const refs = { slotSlugs: ["express", "slot_3h", "slot_day"], locationIds: [A, B] };
const prices = { express: "220", slot_3h: "170", slot_day: "140" };

const table = (over: Partial<OptionInput> = {}) => parseOption({ tariffKind: "slot_table", prices, ...over }, refs);

describe("flat", () => {
  it.each([
    ["200", 200],
    [" 200,50 ", 200.5],
    ["0.5", 0.5],
    ["0", 0],
  ])("reads the price %j", (price, value) => {
    expect(parseOption({ tariffKind: "flat", price }, refs)).toEqual({
      ok: true,
      option: { tariffKind: "flat", tariffParams: { price: value }, formDefaults: {} },
    });
  });

  it.each([
    ["", "required"],
    ["  ", "required"],
    ["-5", "invalid"],
    ["1e5", "invalid"],
    ["200 Kč", "invalid"],
    ["1,234,5", "invalid"],
  ])("rejects the price %j as %s", (price, code) => {
    expect(parseOption({ tariffKind: "flat", price }, refs)).toEqual({ ok: false, fieldErrors: { price: code } });
  });

  it("ignores slot prices left in the form", () => {
    expect(parseOption({ tariffKind: "flat", price: "200", prices: { express: "мусор" } }, refs)).toMatchObject({ ok: true });
  });
});

describe("slot_table", () => {
  it("builds params that the pricing accepts", () => {
    const result = table({ locationPrices: { [A]: { express: "200", slot_3h: "" }, [B]: { express: " " } } });
    expect(result).toEqual({
      ok: true,
      option: {
        tariffKind: "slot_table",
        // Пустые цены точки не пишутся: действует общая цена.
        tariffParams: { default: { express: 220, slot_3h: 170, slot_day: 140 }, byLocation: { [A]: { express: 200 } } },
        formDefaults: {},
      },
    });
    const quote = quoteTariff("slot_table", result.ok && result.option.tariffParams, { slotSlug: "express", locationId: A }, {
      optionName: "Доставка",
      slots: refs.slotSlugs.map((slug) => ({ slug, label: slug, base_price: 1 })),
    });
    expect(quote).toMatchObject({ ok: true, quote: { total: 200 } });
  });

  it("omits byLocation when no location has its own price", () => {
    expect(table()).toMatchObject({ ok: true, option: { tariffParams: { default: expect.any(Object) } } });
    const result = table();
    expect(result.ok && "byLocation" in result.option.tariffParams).toBe(false);
  });

  it("requires a price for every slot and points at the field", () => {
    expect(table({ prices: { express: "220", slot_3h: "" } })).toEqual({
      ok: false,
      fieldErrors: { "prices.slot_3h": "required", "prices.slot_day": "required" },
    });
    expect(table({ locationPrices: { [A]: { express: "дорого" } } })).toEqual({
      ok: false,
      fieldErrors: { [`locationPrices.${A}.express`]: "invalid" },
    });
  });

  it("rejects an unknown slot and a location of another client", () => {
    expect(table({ prices: { ...prices, expres: "220" } })).toEqual({ ok: false, fieldErrors: { tariffKind: "invalid" } });
    expect(table({ locationPrices: { "33333333-3333-4333-8333-333333333333": { express: "1" } } })).toEqual({
      ok: false,
      fieldErrors: { tariffKind: "invalid" },
    });
  });
});

describe("pickup location", () => {
  it("goes to form_defaults when it belongs to the client", () => {
    expect(table({ pickupLocationId: B })).toMatchObject({ ok: true, option: { formDefaults: { pickupLocationId: B } } });
    expect(table({ pickupLocationId: "" })).toMatchObject({ ok: true, option: { formDefaults: {} } });
  });

  it.each(["33333333-3333-4333-8333-333333333333", "склад"])("rejects %j", (pickupLocationId) => {
    expect(table({ pickupLocationId })).toEqual({ ok: false, fieldErrors: { pickupLocationId: "invalid" } });
  });
});

it.each([undefined, null, "flat", {}, { tariffKind: "per_km" }, { tariffKind: "flat", price: 200 }])(
  "rejects malformed input %j",
  (raw) => {
    expect(parseOption(raw, refs).ok).toBe(false);
  },
);

describe("buyout (ADR-0008 §4)", () => {
  const buyout = { buyoutFee: "50", buyoutLimit: "3 000" };

  it("goes to tariff_params.extras for any tariff kind", () => {
    const flat = parseOption({ tariffKind: "flat", price: "200", ...buyout }, refs);
    expect(flat).toEqual({
      ok: true,
      option: {
        tariffKind: "flat",
        tariffParams: { price: 200, extras: { buyoutFee: 50, buyoutLimit: 3000 } },
        formDefaults: {},
      },
    });
    const slots = table(buyout);
    expect(slots).toMatchObject({ ok: true, option: { tariffParams: { extras: { buyoutFee: 50, buyoutLimit: 3000 } } } });
    const quote = quoteTariff("flat", flat.ok && flat.option.tariffParams, { slotSlug: "express", locationId: null, buyout: true }, {
      optionName: "Забор",
      slots: [],
    });
    expect(quote).toMatchObject({ ok: true, quote: { total: 250 } });
  });

  it("has no extras when both fields are empty", () => {
    const result = table({ buyoutFee: " ", buyoutLimit: "" });
    expect(result.ok && "extras" in result.option.tariffParams).toBe(false);
  });

  it("requires the fee and the limit together", () => {
    expect(table({ buyoutFee: "50" })).toEqual({ ok: false, fieldErrors: { buyoutLimit: "required" } });
    expect(table({ buyoutLimit: "3000" })).toEqual({ ok: false, fieldErrors: { buyoutFee: "required" } });
  });

  it("accepts a free buyout but not a zero limit", () => {
    expect(table({ buyoutFee: "0", buyoutLimit: "3000" })).toMatchObject({ ok: true });
    expect(table({ buyoutFee: "50", buyoutLimit: "0" })).toEqual({ ok: false, fieldErrors: { buyoutLimit: "invalid" } });
    expect(table({ buyoutFee: "много", buyoutLimit: "3000" })).toEqual({ ok: false, fieldErrors: { buyoutFee: "invalid" } });
  });
});

describe("delivery location (pickup service, ADR-0008 §8)", () => {
  const D = "44444444-4444-4444-8444-444444444444";

  it("goes to form_defaults when it is the client's drop-off point", () => {
    const result = parseOption({ tariffKind: "flat", price: "200", deliveryLocationId: D }, refs, [D]);
    expect(result).toMatchObject({ ok: true, option: { formDefaults: { deliveryLocationId: D } } });
  });

  it.each([A, "депо"])("rejects %j", (deliveryLocationId) => {
    expect(parseOption({ tariffKind: "flat", price: "200", deliveryLocationId }, refs, [D])).toEqual({
      ok: false,
      fieldErrors: { deliveryLocationId: "invalid" },
    });
  });
});
