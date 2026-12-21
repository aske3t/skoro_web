import { describe, expect, it } from "vitest";
import { cityDelivery } from "./city-delivery";
import { getFormFieldErrors, getFormKind } from "./index";

const LOCATION = "11111111-1111-4111-8111-111111111111";
const DROPOFF = "22222222-2222-4222-8222-222222222222";
const BASE = { pickupAddress: "Brno, Česká 1", deliveryAddress: "Brno, Veveří 2" };

const parse = (input: Record<string, unknown>) => cityDelivery.schema.safeParse(input);

function errorsOf(input: Record<string, unknown>) {
  const result = parse(input);
  if (result.success) throw new Error("expected a validation error");
  return getFormFieldErrors(result.error);
}

function valuesOf(input: Record<string, unknown>) {
  const result = parse(input);
  if (!result.success) throw new Error(JSON.stringify(result.error.issues));
  return result.data;
}

describe("city_delivery schema", () => {
  it("accepts the minimal form as soon as possible", () => {
    expect(valuesOf(BASE)).toEqual({
      pickupLocationId: null,
      pickupAddress: "Brno, Česká 1",
      deliveryLocationId: null,
      deliveryAddress: "Brno, Veveří 2",
      recipientName: null,
      recipientPhone: null,
      deliveryAt: null,
      comment: null,
      buyout: null,
    });
  });

  it("trims text and turns empty optional fields into null", () => {
    const values = valuesOf({ ...BASE, deliveryAddress: "  Brno, Veveří 2 ", recipientName: "   ", comment: "" });
    expect(values.deliveryAddress).toBe("Brno, Veveří 2");
    expect(values.recipientName).toBeNull();
    expect(values.comment).toBeNull();
  });

  describe("pickup", () => {
    it("accepts a client location instead of an address", () => {
      const values = valuesOf({ pickupLocationId: LOCATION, deliveryAddress: "Brno, Veveří 2" });
      expect(values.pickupLocationId).toBe(LOCATION);
      expect(values.pickupAddress).toBeNull();
    });

    it("prefers the location when both are sent", () => {
      expect(valuesOf({ ...BASE, pickupLocationId: LOCATION }).pickupAddress).toBeNull();
    });

    it("requires one of the two", () => {
      expect(errorsOf({ deliveryAddress: "Brno" })).toEqual({ pickupAddress: "required" });
    });

    it("rejects a location that is not a uuid", () => {
      expect(errorsOf({ ...BASE, pickupLocationId: "office" })).toEqual({ pickupLocationId: "invalid" });
    });
  });

  describe("delivery", () => {
    it("requires an address or a drop-off point", () => {
      expect(errorsOf({ pickupAddress: "Brno" })).toEqual({ deliveryAddress: "required" });
    });

    it("accepts a drop-off point instead of an address and prefers it when both are sent", () => {
      const values = valuesOf({ ...BASE, deliveryLocationId: DROPOFF });
      expect(values.deliveryLocationId).toBe(DROPOFF);
      expect(values.deliveryAddress).toBeNull();
      expect(valuesOf({ pickupAddress: "Brno", deliveryLocationId: DROPOFF }).deliveryLocationId).toBe(DROPOFF);
    });

    it("rejects a drop-off point that is not a uuid", () => {
      expect(errorsOf({ ...BASE, deliveryLocationId: "depot" })).toEqual({ deliveryLocationId: "invalid" });
    });

    it("rejects the same point for pickup and delivery", () => {
      expect(errorsOf({ pickupLocationId: LOCATION, deliveryLocationId: LOCATION })).toEqual({
        deliveryLocationId: "invalid",
      });
    });

    it("allows a pickup point and a drop-off point together", () => {
      const values = valuesOf({ pickupLocationId: LOCATION, deliveryLocationId: DROPOFF });
      expect(values).toMatchObject({ pickupAddress: null, deliveryAddress: null });
    });
  });

  it("reuses the phone rule from leads", () => {
    expect(valuesOf({ ...BASE, recipientPhone: "777 123 456" }).recipientPhone).toBe("+420777123456");
    expect(errorsOf({ ...BASE, recipientPhone: "123" })).toEqual({ recipientPhone: "invalid" });
  });

  it("reuses the length limits from leads", () => {
    expect(errorsOf({ ...BASE, deliveryAddress: "x".repeat(301) })).toEqual({ deliveryAddress: "too_long" });
    expect(errorsOf({ ...BASE, recipientName: "x".repeat(101) })).toEqual({ recipientName: "too_long" });
    expect(errorsOf({ ...BASE, comment: "x".repeat(4001) })).toEqual({ comment: "too_long" });
  });

  describe("delivery time", () => {
    it("reads the time as Prague time", () => {
      const values = valuesOf({ ...BASE, deliveryMode: "at", deliveryAt: "2026-07-15T12:00" });
      expect(values.deliveryAt?.toISOString()).toBe("2026-07-15T10:00:00.000Z");
    });

    it("ignores the time when the mode is as soon as possible", () => {
      expect(valuesOf({ ...BASE, deliveryMode: "asap", deliveryAt: "2026-07-15T12:00" }).deliveryAt).toBeNull();
    });

    it("requires the time in the at mode", () => {
      expect(errorsOf({ ...BASE, deliveryMode: "at" })).toEqual({ deliveryAt: "required" });
    });

    it("rejects a time that cannot be read or does not exist", () => {
      expect(errorsOf({ ...BASE, deliveryMode: "at", deliveryAt: "tomorrow" })).toEqual({ deliveryAt: "invalid" });
      expect(errorsOf({ ...BASE, deliveryMode: "at", deliveryAt: "2026-03-29T02:30" })).toEqual({ deliveryAt: "invalid" });
    });

    it("rejects an unknown mode", () => {
      expect(errorsOf({ ...BASE, deliveryMode: "tomorrow" })).toEqual({ deliveryMode: "invalid" });
    });
  });
});

describe("city_delivery tariff request", () => {
  it("passes the slot and the pickup location", () => {
    const values = valuesOf({ pickupLocationId: LOCATION, deliveryAddress: "Brno" });
    expect(cityDelivery.toTariffRequest(values, "express")).toEqual({
      slotSlug: "express",
      locationId: LOCATION,
      buyout: false,
    });
  });

  it("has no location for a typed address", () => {
    expect(cityDelivery.toTariffRequest(valuesOf(BASE), "slot_day")).toEqual({
      slotSlug: "slot_day",
      locationId: null,
      buyout: false,
    });
  });

  it("asks for the buyout fee when the buyout is checked", () => {
    const values = valuesOf({ ...BASE, buyout: "on", buyoutAmount: "1200" });
    expect(cityDelivery.toTariffRequest(values, "express")).toMatchObject({ buyout: true });
  });
});

describe("city_delivery summary", () => {
  const noLocation = { pickupLocationName: null };

  it("shows only what was filled", () => {
    expect(cityDelivery.summarize(valuesOf(BASE), noLocation)).toEqual([
      { field: "pickup", label: "Откуда", value: "Brno, Česká 1" },
      { field: "deliveryAddress", label: "Куда", value: "Brno, Veveří 2" },
      { field: "deliveryTime", label: "Когда доставить", value: "Как можно скорее" },
    ]);
  });

  it("shows everything for a full form", () => {
    const values = valuesOf({
      pickupLocationId: LOCATION,
      deliveryAddress: "Brno",
      recipientName: "Иван",
      recipientPhone: "+420777123456",
      deliveryMode: "at",
      deliveryAt: "2026-07-15T12:05",
      comment: "Позвонить заранее",
    });
    expect(cityDelivery.summarize(values, { pickupLocationName: "Склад" })).toEqual([
      { field: "pickup", label: "Откуда", value: "Склад" },
      { field: "deliveryAddress", label: "Куда", value: "Brno" },
      { field: "deliveryTime", label: "Когда доставить", value: "15.07.2026, 12:05" },
      { field: "recipientName", label: "Имя получателя", value: "Иван" },
      { field: "recipientPhone", label: "Телефон получателя", value: "+420777123456" },
      { field: "comment", label: "Комментарий по заказу", value: "Позвонить заранее" },
    ]);
  });

  it("names the drop-off point instead of an address", () => {
    const values = valuesOf({ pickupAddress: "Brno, Česká 1", deliveryLocationId: DROPOFF });
    const lines = cityDelivery.summarize(values, { pickupLocationName: null, deliveryLocationName: "Депо" });
    expect(lines[1]).toEqual({ field: "deliveryAddress", label: "Куда", value: "Депо" });
  });
});

describe("city_delivery order helpers", () => {
  it("give the time and the chosen point", () => {
    const values = valuesOf({ pickupLocationId: LOCATION, deliveryAddress: "Brno", deliveryMode: "at", deliveryAt: "2026-07-15T12:00" });
    expect(cityDelivery.deliveryAt(values)?.toISOString()).toBe("2026-07-15T10:00:00.000Z");
    expect(cityDelivery.pickupLocationId(values)).toBe(LOCATION);
    expect(cityDelivery.deliveryAt(valuesOf(BASE))).toBeNull();
    expect(cityDelivery.pickupLocationId(valuesOf(BASE))).toBeNull();
    expect(cityDelivery.deliveryLocationId(valuesOf(BASE))).toBeNull();
    expect(cityDelivery.deliveryLocationId(valuesOf({ ...BASE, deliveryLocationId: DROPOFF }))).toBe(DROPOFF);
  });

  it("fill the order columns, with the point addresses when points are chosen", () => {
    const typed = valuesOf({ ...BASE, recipientName: "Иван", recipientPhone: "777123456", comment: "Этаж 3" });
    expect(cityDelivery.orderColumns(typed, { pickupAddress: null, deliveryAddress: null })).toEqual({
      fromAddress: "Brno, Česká 1",
      toAddress: "Brno, Veveří 2",
      recipientContact: "Иван, +420777123456",
      comment: "Этаж 3",
    });

    const atPoint = valuesOf({ pickupLocationId: LOCATION, deliveryAddress: "Brno" });
    expect(cityDelivery.orderColumns(atPoint, { pickupAddress: "Brno, Skladová 1", deliveryAddress: null })).toEqual({
      fromAddress: "Brno, Skladová 1",
      toAddress: "Brno",
      recipientContact: null,
      comment: null,
    });

    const toDepot = valuesOf({ pickupAddress: "Brno, Česká 1", deliveryLocationId: DROPOFF });
    expect(cityDelivery.orderColumns(toDepot, { pickupAddress: null, deliveryAddress: "Brno, Depo 5" })).toMatchObject({
      fromAddress: "Brno, Česká 1",
      toAddress: "Brno, Depo 5",
    });
  });

  it("make a JSON snapshot with the time as ISO", () => {
    const values = valuesOf({ ...BASE, deliveryMode: "at", deliveryAt: "2026-07-15T12:00" });
    expect(JSON.parse(JSON.stringify(cityDelivery.snapshot(values)))).toEqual({
      pickupLocationId: null,
      pickupAddress: "Brno, Česká 1",
      deliveryLocationId: null,
      deliveryAddress: "Brno, Veveří 2",
      recipientName: null,
      recipientPhone: null,
      deliveryAt: "2026-07-15T10:00:00.000Z",
      comment: null,
      buyout: null,
    });
  });

  it("composes a local number like the site form does", () => {
    expect(valuesOf({ ...BASE, recipientPhone: "0777 123 456" }).recipientPhone).toBe("+420777123456");
  });
});

describe("city_delivery snapshot", () => {
  it("round-trips the values, the time included", () => {
    const values = valuesOf({
      pickupLocationId: LOCATION,
      deliveryAddress: "Brno",
      recipientName: "Иван",
      deliveryMode: "at",
      deliveryAt: "2026-07-15T12:00",
      comment: "Этаж 3",
    });
    const stored = JSON.parse(JSON.stringify(cityDelivery.snapshot(values)));
    expect(cityDelivery.fromSnapshot(stored)).toEqual(values);
  });

  it("ignores the fields the order adds to the snapshot", () => {
    const stored = {
      ...JSON.parse(JSON.stringify(cityDelivery.snapshot(valuesOf(BASE)))),
      pickupLocation: null,
      slot: { slug: "express", label: "Экспресс" },
      paymentMethod: "invoice",
    };
    expect(cityDelivery.fromSnapshot(stored)).toEqual(valuesOf(BASE));
  });

  it("reads a snapshot from before drop-off points", () => {
    const { deliveryLocationId, ...old } = JSON.parse(JSON.stringify(cityDelivery.snapshot(valuesOf(BASE))));
    expect(deliveryLocationId).toBeNull();
    expect(cityDelivery.fromSnapshot(old)).toEqual(valuesOf(BASE));
  });

  it("round-trips a drop-off point", () => {
    const values = valuesOf({ pickupLocationId: LOCATION, deliveryLocationId: DROPOFF });
    expect(cityDelivery.fromSnapshot(JSON.parse(JSON.stringify(cityDelivery.snapshot(values))))).toEqual(values);
  });

  it.each([null, "text", {}, { deliveryAddress: "Brno" }, { ...BASE, deliveryAt: "soon" }])(
    "returns null for a snapshot it cannot read: %j",
    (snapshot) => {
      expect(cityDelivery.fromSnapshot(snapshot)).toBeNull();
    },
  );
});

describe("city_delivery buyout (ADR-0008 §4)", () => {
  it("reads the amount and the order number when checked", () => {
    const values = valuesOf({ ...BASE, buyout: "on", buyoutAmount: " 1 200,50 ", buyoutOrderRef: " A-17 " });
    expect(values.buyout).toEqual({ amount: 1200.5, orderRef: "A-17" });
    expect(cityDelivery.buyout(values)).toEqual({ amount: 1200.5, orderRef: "A-17" });
  });

  it("has no order number unless given", () => {
    expect(valuesOf({ ...BASE, buyout: "on", buyoutAmount: "300" }).buyout).toEqual({ amount: 300, orderRef: null });
  });

  it("ignores the buyout fields when unchecked", () => {
    const values = valuesOf({ ...BASE, buyoutAmount: "abc", buyoutOrderRef: "A-17" });
    expect(values.buyout).toBeNull();
    expect(cityDelivery.buyout(values)).toBeNull();
  });

  it("requires the amount when checked", () => {
    expect(errorsOf({ ...BASE, buyout: "on" })).toEqual({ buyoutAmount: "required" });
  });

  it.each(["0", "-5", "12abc", "1234567", "1,234"])("rejects the amount %s", (amount) => {
    expect(errorsOf({ ...BASE, buyout: "on", buyoutAmount: amount })).toEqual({ buyoutAmount: "invalid" });
  });

  it("limits the order number", () => {
    expect(errorsOf({ ...BASE, buyout: "on", buyoutAmount: "10", buyoutOrderRef: "x".repeat(101) })).toEqual({
      buyoutOrderRef: "too_long",
    });
  });

  it("shows the courier what to pay and for which order", () => {
    const summary = (input: Record<string, unknown>) =>
      cityDelivery.summarize(valuesOf({ ...BASE, buyout: "on", ...input }), { pickupLocationName: null });
    expect(summary({ buyoutAmount: "1200", buyoutOrderRef: "A-17" })).toContainEqual({
      field: "buyout",
      label: "💰 Выкуп",
      value: "1200 Kč, заказ №A-17",
    });
    expect(summary({ buyoutAmount: "1200" })).toContainEqual({ field: "buyout", label: "💰 Выкуп", value: "1200 Kč" });
  });

  it("round-trips through the snapshot and reads snapshots from before the buyout", () => {
    const values = valuesOf({ ...BASE, buyout: "on", buyoutAmount: "1200", buyoutOrderRef: "A-17" });
    expect(cityDelivery.fromSnapshot(JSON.parse(JSON.stringify(cityDelivery.snapshot(values))))).toEqual(values);

    const { buyout, ...old } = JSON.parse(JSON.stringify(cityDelivery.snapshot(valuesOf(BASE))));
    expect(buyout).toBeNull();
    expect(cityDelivery.fromSnapshot(old)).toEqual(valuesOf(BASE));
  });
});

describe("city_delivery defaults", () => {
  it("accepts a drop-off point for «Куда», as in a pickup service", () => {
    expect(cityDelivery.defaultsSchema.safeParse({ deliveryLocationId: DROPOFF }).success).toBe(true);
    expect(cityDelivery.defaultsSchema.safeParse({ deliveryLocationId: "depot" }).success).toBe(false);
  });

  it("accepts the point roles of a service (P-59)", () => {
    const points = { pickup: [LOCATION], delivery: [DROPOFF] };
    expect(cityDelivery.defaultsSchema.safeParse({ points, deliveryLocationId: DROPOFF }).success).toBe(true);
    expect(cityDelivery.defaultsSchema.safeParse({ points: { pickup: ["shop"], delivery: [] } }).success).toBe(false);
    expect(cityDelivery.defaultsSchema.safeParse({ points: { pickup: [] } }).success).toBe(false);
  });

  it("accepts a fixed pickup point", () => {
    expect(cityDelivery.defaultsSchema.safeParse({ pickupLocationId: LOCATION }).success).toBe(true);
    expect(cityDelivery.defaultsSchema.safeParse({}).success).toBe(true);
  });

  it("rejects a typo instead of ignoring it", () => {
    expect(cityDelivery.defaultsSchema.safeParse({ pickup_location: LOCATION }).success).toBe(false);
    expect(cityDelivery.defaultsSchema.safeParse({ pickupLocationId: "office" }).success).toBe(false);
  });
});

describe("registry", () => {
  it("finds city_delivery", () => {
    expect(getFormKind("city_delivery")?.fields.map((f) => f.name)).toContain("deliveryAddress");
  });

  it.each(["unknown", "", "constructor"])("has no form kind %s", (kind) => {
    expect(getFormKind(kind)).toBeNull();
  });
});
