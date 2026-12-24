import { describe, expect, it } from "vitest";
import { isTariffValid, quoteTariff, tariffExtras } from "./index";

const CONTEXT = {
  optionName: "Доставка по городу",
  slots: [
    { slug: "express", label: "Экспресс", base_price: 240 },
    { slug: "slot_3h", label: "За 3 часа", base_price: 180 },
    { slug: "slot_day", label: "В течение дня", base_price: 150 },
  ],
};
const LOCATION = "11111111-1111-4111-8111-111111111111";
const OTHER_LOCATION = "22222222-2222-4222-8222-222222222222";
const INVALID = { ok: false, code: "tariff_invalid" };

const request = (slotSlug: string, locationId: string | null = null) => ({ slotSlug, locationId });

describe("slot_table", () => {
  const params = {
    default: { express: 220, slot_3h: 170 },
    byLocation: { [LOCATION]: { express: 200 } },
  };
  const totalFor = (slotSlug: string, locationId: string | null = null) => {
    const result = quoteTariff("slot_table", params, request(slotSlug, locationId), CONTEXT);
    return result.ok ? result.quote.total : null;
  };

  it("looks up location × slot first", () => {
    expect(totalFor("express", LOCATION)).toBe(200);
  });

  it("falls back to default × slot", () => {
    expect(totalFor("slot_3h", LOCATION)).toBe(170);
    expect(totalFor("express", OTHER_LOCATION)).toBe(220);
    expect(totalFor("express")).toBe(220);
  });

  it("falls back to the base price of the slot", () => {
    expect(totalFor("slot_day")).toBe(150);
    expect(totalFor("slot_day", LOCATION)).toBe(150);
  });

  it("keeps a zero price instead of falling through", () => {
    const result = quoteTariff("slot_table", { default: { express: 0 } }, request("express"), CONTEXT);
    expect(result).toMatchObject({ ok: true, quote: { total: 0 } });
  });

  it("works without byLocation", () => {
    const result = quoteTariff("slot_table", { default: { express: 220 } }, request("express"), CONTEXT);
    expect(result).toMatchObject({ ok: true, quote: { total: 220 } });
  });

  it("returns a full quote for the order snapshot", () => {
    expect(quoteTariff("slot_table", params, request("express"), CONTEXT)).toEqual({
      ok: true,
      quote: {
        total: 220,
        currency: "CZK",
        breakdown: [{ label: "Экспресс", amount: 220 }],
        pricingVersion: "slot_table/1",
      },
    });
  });

  it("gives two clients different prices on the same slot", () => {
    const first = quoteTariff("slot_table", { default: { express: 220 } }, request("express"), CONTEXT);
    const second = quoteTariff("slot_table", { default: { express: 199 } }, request("express"), CONTEXT);
    expect(first).toMatchObject({ quote: { total: 220 } });
    expect(second).toMatchObject({ quote: { total: 199 } });
  });

  it.each([
    ["null", null],
    ["a string", "220"],
    ["no default", {}],
    ["a price as text", { default: { express: "220" } }],
    ["a negative price", { default: { express: -1 } }],
    ["an unknown key", { default: {}, by_location: {} }],
    ["a location that is not a uuid", { default: {}, byLocation: { office: { express: 1 } } }],
    ["a misspelled slot in default", { default: { expres: 220 } }],
    ["a misspelled slot in a location", { default: {}, byLocation: { [LOCATION]: { expres: 200 } } }],
  ])("rejects broken params: %s", (_name, broken) => {
    expect(quoteTariff("slot_table", broken, request("express"), CONTEXT)).toEqual(INVALID);
  });

  it("rejects an unknown slot", () => {
    expect(quoteTariff("slot_table", params, request("night"), CONTEXT)).toEqual(INVALID);
  });
});

describe("flat", () => {
  it("charges the same price on any slot", () => {
    for (const slug of ["express", "slot_day"]) {
      expect(quoteTariff("flat", { price: 500 }, request(slug), CONTEXT)).toEqual({
        ok: true,
        quote: {
          total: 500,
          currency: "CZK",
          breakdown: [{ label: "Доставка по городу", amount: 500 }],
          pricingVersion: "flat/1",
        },
      });
    }
  });

  it.each([
    ["no price", {}],
    ["a negative price", { price: -1 }],
    ["an unknown key", { price: 1, extra: true }],
  ])("rejects broken params: %s", (_name, broken) => {
    expect(quoteTariff("flat", broken, request("express"), CONTEXT)).toEqual(INVALID);
  });
});

describe("registry", () => {
  it.each(["percent", "", "constructor", "__proto__"])("rejects an unknown kind: %s", (kind) => {
    expect(quoteTariff(kind, { price: 1 }, request("express"), CONTEXT)).toEqual(INVALID);
  });
});

describe("isTariffValid", () => {
  const refs = { slotSlugs: ["express", "slot_3h", "slot_day"], locationIds: [LOCATION] };

  it("accepts what the pricing accepts", () => {
    expect(isTariffValid("flat", { price: 200 }, refs)).toBe(true);
    expect(isTariffValid("slot_table", { default: { express: 220 }, byLocation: { [LOCATION]: { express: 200 } } }, refs)).toBe(true);
  });

  it.each([
    ["an unknown kind", "per_km", { price: 1 }],
    ["a negative price", "flat", { price: -1 }],
    ["an extra key", "flat", { price: 1, currency: "EUR" }],
    ["an unknown slot", "slot_table", { default: { expres: 220 } }],
    ["an unknown slot of a location", "slot_table", { default: {}, byLocation: { [LOCATION]: { expres: 1 } } }],
    ["a location of another client", "slot_table", { default: {}, byLocation: { [OTHER_LOCATION]: { express: 1 } } }],
  ])("rejects %s", (_, kind, params) => {
    expect(isTariffValid(kind, params, refs)).toBe(false);
  });
});

describe("extras: buyout fee (ADR-0008 §3, §4)", () => {
  const extras = { buyoutFee: 50, buyoutLimit: 3000 };
  const withBuyout = (slotSlug: string) => ({ ...request(slotSlug), buyout: true });

  it("adds the fee as a separate line of any tariff kind", () => {
    expect(quoteTariff("flat", { price: 200, extras }, withBuyout("express"), CONTEXT)).toEqual({
      ok: true,
      quote: {
        total: 250,
        currency: "CZK",
        breakdown: [
          { label: "Доставка по городу", amount: 200 },
          { label: "Выкуп", amount: 50, kind: "buyout_fee" },
        ],
        pricingVersion: "flat/1",
      },
    });
    const slots = quoteTariff("slot_table", { default: { express: 220 }, extras }, withBuyout("express"), CONTEXT);
    expect(slots).toMatchObject({ ok: true, quote: { total: 270 } });
  });

  it("charges nothing extra without the buyout", () => {
    const result = quoteTariff("flat", { price: 200, extras }, request("express"), CONTEXT);
    expect(result).toMatchObject({ ok: true, quote: { total: 200, breakdown: [{ amount: 200 }] } });
  });

  it("refuses a buyout the tariff has no fee for", () => {
    expect(quoteTariff("flat", { price: 200 }, withBuyout("express"), CONTEXT)).toEqual(INVALID);
  });

  it.each([
    ["a fee without a limit", { buyoutFee: 50 }],
    ["a limit without a fee", { buyoutLimit: 3000 }],
    ["a negative fee", { buyoutFee: -1, buyoutLimit: 3000 }],
    ["a zero limit", { buyoutFee: 50, buyoutLimit: 0 }],
    ["an unknown key", { buyoutFee: 50, buyoutLimit: 3000, van: 100 }],
  ])("rejects broken extras: %s", (_name, broken) => {
    expect(quoteTariff("flat", { price: 200, extras: broken }, request("express"), CONTEXT)).toEqual(INVALID);
    expect(isTariffValid("flat", { price: 200, extras: broken }, { slotSlugs: [], locationIds: [] })).toBe(false);
  });

  it("is valid on save next to the params of the kind", () => {
    const refs = { slotSlugs: ["express"], locationIds: [] };
    expect(isTariffValid("slot_table", { default: { express: 1 }, extras }, refs)).toBe(true);
    expect(isTariffValid("flat", { price: 1, extras: {} }, refs)).toBe(true);
  });

  it("tells the form the fee and the limit, or null", () => {
    expect(tariffExtras("flat", { price: 200, extras })).toEqual({ buyout: { fee: 50, limit: 3000 } });
    expect(tariffExtras("flat", { price: 200 })).toEqual({ buyout: null });
    expect(tariffExtras("flat", { price: 200, extras: { buyoutFee: 50 } })).toBeNull();
    expect(tariffExtras("per_km", { price: 200 })).toBeNull();
  });
});

describe("quote: the manager sets the price (P-62)", () => {
  const refs = { slotSlugs: ["express"], locationIds: [] };

  it("is a valid tariff with empty params", () => {
    expect(isTariffValid("quote", {}, refs)).toBe(true);
  });

  it("takes no params: a price in it would look like a tariff that is not applied", () => {
    expect(isTariffValid("quote", { price: 100 }, refs)).toBe(false);
  });

  it("never prices an order", () => {
    expect(quoteTariff("quote", {}, request("express"), CONTEXT)).toEqual(INVALID);
  });

  it("has no buyout", () => {
    expect(tariffExtras("quote", {})).toEqual({ buyout: null });
  });
});
