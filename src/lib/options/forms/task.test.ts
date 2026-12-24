import { describe, expect, it } from "vitest";
import { parsePragueLocal } from "../../orders/prague-time";
import { getFormFieldErrors, getFormKind } from "./index";
import { task, type TaskValues } from "./task";

const LOCATION = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

const route = (...points: Record<string, string>[]) => JSON.stringify(points);
const BASE = {
  task: "Собрать шкаф и вывезти коробки",
  route: route({ address: "Brno, Česká 1" }, { address: "Brno, Veveří 2" }),
  vehicles: "car",
};

const parse = (input: Record<string, unknown>) => task.schema.safeParse(input);

function errorsOf(input: Record<string, unknown>) {
  const result = parse(input);
  if (result.success) throw new Error("expected a validation error");
  return getFormFieldErrors(result.error);
}

function valuesOf(input: Record<string, unknown>): TaskValues {
  const result = parse(input);
  if (!result.success) throw new Error(JSON.stringify(result.error.issues));
  return result.data;
}

const at = (local: string) => parsePragueLocal(local) as Date;

describe("task schema", () => {
  it("is registered as the «task» form", () => {
    expect(getFormKind("task")).toBe(task);
  });

  it("accepts a task with two addresses as soon as possible", () => {
    expect(valuesOf(BASE)).toEqual({
      task: "Собрать шкаф и вывезти коробки",
      points: [
        { locationId: null, locationName: null, address: "Brno, Česká 1", contact: null, time: null },
        { locationId: null, locationName: null, address: "Brno, Veveří 2", contact: null, time: null },
      ],
      vehicles: ["car"],
      time: { mode: "asap" },
    });
  });

  it("requires the task text", () => {
    expect(errorsOf({ ...BASE, task: "   " })).toEqual({ task: "required" });
  });

  it("limits the task text to 2000 characters", () => {
    expect(valuesOf({ ...BASE, task: "a".repeat(2000) }).task).toHaveLength(2000);
    expect(errorsOf({ ...BASE, task: "a".repeat(2001) })).toEqual({ task: "too_long" });
  });

  it("takes one point: a task can be at a single address", () => {
    expect(valuesOf({ ...BASE, route: route({ address: "Brno, Česká 1" }) }).points).toHaveLength(1);
  });

  it("requires at least one point", () => {
    expect(errorsOf({ ...BASE, route: "[]" })).toEqual({ route: "required" });
    expect(errorsOf({ ...BASE, route: "" })).toEqual({ route: "required" });
  });

  it("takes at most ten points", () => {
    const points = Array.from({ length: 11 }, (_, i) => ({ address: `Brno ${i}` }));
    expect(valuesOf({ ...BASE, route: route(...points.slice(0, 10)) }).points).toHaveLength(10);
    expect(errorsOf({ ...BASE, route: route(...points) })).toEqual({ route: "invalid" });
  });

  it("refuses a route that is not a list of points", () => {
    expect(errorsOf({ ...BASE, route: "{" })).toEqual({ route: "invalid" });
    expect(errorsOf({ ...BASE, route: '{"address":"x"}' })).toEqual({ route: "invalid" });
    expect(errorsOf({ ...BASE, route: '["x"]' })).toEqual({ "route.0": "invalid" });
  });

  it("names the point without an address", () => {
    expect(errorsOf({ ...BASE, route: route({ address: "Brno" }, { address: " " }) })).toEqual({
      "route.1.address": "required",
    });
  });

  it("limits the address and the contact of a point", () => {
    const long = route({ address: "a".repeat(301), contact: "b".repeat(201) });
    expect(errorsOf({ ...BASE, route: long })).toEqual({ "route.0.address": "too_long", "route.0.contact": "too_long" });
  });

  it("takes a client point instead of an address and drops the typed text", () => {
    const values = valuesOf({ ...BASE, route: route({ locationId: LOCATION.toUpperCase(), address: "typed" }, { address: "B" }) });
    expect(values.points[0]).toMatchObject({ locationId: LOCATION, address: null });
  });

  it("refuses a point id that is not a uuid", () => {
    expect(errorsOf({ ...BASE, route: route({ locationId: "x" }) })).toEqual({ "route.0.locationId": "invalid" });
  });

  it("keeps the contact of a point", () => {
    const values = valuesOf({ ...BASE, route: route({ address: "Brno", contact: " Иван, +420 777 123 456 " }) });
    expect(values.points[0].contact).toBe("Иван, +420 777 123 456");
  });

  it("takes vehicles as a comma list, at least one", () => {
    expect(valuesOf({ ...BASE, vehicles: "truck,car,truck" }).vehicles).toEqual(["car", "truck"]);
    expect(errorsOf({ ...BASE, vehicles: "" })).toEqual({ vehicles: "required" });
    expect(errorsOf({ ...BASE, vehicles: "car,bus" })).toEqual({ vehicles: "invalid" });
  });

  it("takes the task time: to a time or by a deadline", () => {
    expect(valuesOf({ ...BASE, timeMode: "at", timeAt: "2026-12-24T15:00" }).time).toEqual({
      mode: "at",
      at: at("2026-12-24T15:00"),
    });
    expect(valuesOf({ ...BASE, timeMode: "by", timeAt: "2026-12-24T18:30" }).time).toEqual({
      mode: "by",
      at: at("2026-12-24T18:30"),
    });
  });

  it("requires a valid date for a timed task", () => {
    expect(errorsOf({ ...BASE, timeMode: "by" })).toEqual({ timeAt: "required" });
    expect(errorsOf({ ...BASE, timeMode: "at", timeAt: "24.12" })).toEqual({ timeAt: "invalid" });
    expect(errorsOf({ ...BASE, timeMode: "later" })).toEqual({ timeMode: "invalid" });
  });

  it("ignores the date of a task as soon as possible", () => {
    expect(valuesOf({ ...BASE, timeMode: "asap", timeAt: "2026-12-24T15:00" }).time).toEqual({ mode: "asap" });
  });

  it("takes an own time of a point, or the task time without it", () => {
    const values = valuesOf({
      ...BASE,
      route: route({ address: "A", timeMode: "asap" }, { address: "B", timeMode: "at", timeAt: "2026-12-23T10:00" }, { address: "C" }),
    });
    expect(values.points.map((point) => point.time)).toEqual([
      { mode: "asap" },
      { mode: "at", at: at("2026-12-23T10:00") },
      null,
    ]);
  });

  it("names the point with a broken own time", () => {
    const broken = route({ address: "A" }, { address: "B", timeMode: "by" }, { address: "C", timeMode: "soon" });
    expect(errorsOf({ ...BASE, route: broken })).toEqual({ "route.1.timeAt": "required", "route.2.timeMode": "invalid" });
  });
});

describe("task order", () => {
  const values = (input: Record<string, unknown> = {}) => valuesOf({ ...BASE, ...input });
  const locations = [
    { id: LOCATION, name: "Склад", address: "Brno, Skladová 5" },
    { id: OTHER, name: "Офис", address: "Brno, Kancelářská 1" },
  ];

  it("fills a client point with its name and address", () => {
    const result = task.attachLocations?.(values({ route: route({ locationId: LOCATION }, { address: "B" }) }), locations);
    expect(result).toEqual({
      ok: true,
      values: expect.objectContaining({
        points: [
          { locationId: LOCATION, locationName: "Склад", address: "Brno, Skladová 5", contact: null, time: null },
          { locationId: null, locationName: null, address: "B", contact: null, time: null },
        ],
      }),
    });
  });

  it("names the point that is not the client's or is switched off", () => {
    const result = task.attachLocations?.(values({ route: route({ address: "A" }, { locationId: LOCATION }) }), [locations[1]]);
    expect(result).toEqual({ ok: false, fieldErrors: { "route.1.locationId": "invalid" } });
  });

  it("refuses times in the past, for the task and for each point", () => {
    const now = at("2026-12-24T12:00");
    const past = values({
      timeMode: "at",
      timeAt: "2026-12-24T11:59",
      route: route({ address: "A", timeMode: "by", timeAt: "2026-12-24T12:30" }, { address: "B", timeMode: "at", timeAt: "2026-12-24T12:00" }),
    });
    expect(task.checkTimes?.(past, now)).toEqual({ timeAt: "past", "route.1.timeAt": "past" });
    expect(task.checkTimes?.(values(), now)).toEqual({});
  });

  it("schedules the order to the earliest time when no point is as soon as possible", () => {
    const timed = values({
      timeMode: "by",
      timeAt: "2026-12-25T18:00",
      route: route({ address: "A", timeMode: "at", timeAt: "2026-12-24T10:00" }, { address: "B" }),
    });
    expect(task.deliveryAt(timed)).toEqual(at("2026-12-24T10:00"));
  });

  it("schedules as soon as possible when any point is", () => {
    const mixed = values({ route: route({ address: "A" }, { address: "B", timeMode: "at", timeAt: "2026-12-24T10:00" }) });
    expect(task.deliveryAt(mixed)).toBeNull();
  });

  it("puts the first and the last point into the order columns, the task into the comment", () => {
    const three = values({ route: route({ address: "A" }, { address: "B" }, { address: "C" }) });
    expect(task.orderColumns(three, { pickupAddress: null, deliveryAddress: null })).toEqual({
      fromAddress: "A",
      toAddress: "C",
      recipientContact: null,
      comment: "Собрать шкаф и вывезти коробки",
    });
  });

  it("has no client points by role and no buyout", () => {
    const v = values();
    expect(task.pickupLocationId(v)).toBeNull();
    expect(task.deliveryLocationId(v)).toBeNull();
    expect(task.buyout(v)).toBeNull();
  });

  it("summarizes the task, the route with times and contacts, the time and the vehicles", () => {
    const attached = task.attachLocations?.(
      values({
        vehicles: "car,truck",
        timeMode: "by",
        timeAt: "2026-12-24T18:00",
        route: route(
          { locationId: LOCATION, contact: "Иван" },
          { address: "B", timeMode: "asap" },
          { address: "C", timeMode: "at", timeAt: "2026-12-24T15:30" },
        ),
      }),
      locations,
    );
    if (!attached?.ok) throw new Error("expected attached values");
    expect(task.summarize(attached.values, { pickupLocationName: null })).toEqual([
      { field: "task", label: "Задача", value: "Собрать шкаф и вывезти коробки" },
      { field: "point", label: "Откуда", value: "Склад, Brno, Skladová 5 · Иван" },
      { field: "point", label: "Точка 2", value: "B · как можно скорее" },
      { field: "point", label: "Куда", value: "C · к 24.12.2026, 15:30" },
      { field: "time", label: "Когда", value: "До 24.12.2026, 18:00" },
      { field: "vehicles", label: "Машина", value: "легковая, грузовая" },
    ]);
  });

  it("calls a single point the address", () => {
    const one = values({ route: route({ address: "A" }) });
    expect(task.summarize(one, { pickupLocationName: null })[1]).toEqual({ field: "point", label: "Адрес", value: "A" });
  });

  it("restores the values from the snapshot", () => {
    const original = values({
      timeMode: "at",
      timeAt: "2026-12-24T15:00",
      route: route({ address: "A", contact: "Петр", timeMode: "by", timeAt: "2026-12-24T14:00" }, { address: "B" }),
    });
    const snapshot = JSON.parse(JSON.stringify(task.snapshot(original)));
    expect(task.fromSnapshot({ ...snapshot, pickupLocation: null, slot: null, paymentMethod: "invoice" })).toEqual(original);
    expect(task.fromSnapshot({ task: "x" })).toBeNull();
  });
});
