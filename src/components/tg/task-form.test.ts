import { describe, expect, it } from "vitest";
import { task } from "@/lib/options/forms/task";
import { addPoint, missingFields, newPoint, removePoint, routeJson, type TaskFormState } from "./task-form";

const state = (over: Partial<TaskFormState> = {}): TaskFormState => ({
  task: "Вывезти мебель",
  points: [
    { ...newPoint("a"), address: "Brno, Česká 1" },
    { ...newPoint("b"), address: "Brno, Veveří 2" },
  ],
  vehicles: ["car"],
  timeMode: "asap",
  timeAt: "",
  ...over,
});

describe("routeJson", () => {
  it("sends a client point by id and a typed address as text, with an own time only when set", () => {
    const points = [
      { ...newPoint("a", "11111111-1111-4111-8111-111111111111"), address: "ignored", contact: " Иван " },
      { ...newPoint("b"), address: " Brno ", ownTime: true, timeMode: "at" as const, timeAt: "2026-12-24T15:00" },
      { ...newPoint("c"), address: "Brno 3", timeMode: "by" as const, timeAt: "2026-12-24T18:00" },
    ];
    expect(JSON.parse(routeJson(points))).toEqual([
      { locationId: "11111111-1111-4111-8111-111111111111", contact: "Иван" },
      { address: "Brno", timeMode: "at", timeAt: "2026-12-24T15:00" },
      { address: "Brno 3" },
    ]);
  });

  it("is read by the server form as the same route", () => {
    const parsed = task.schema.safeParse({ task: "x", vehicles: "car", route: routeJson(state().points) });
    expect(parsed.success && parsed.data.points.map((point) => point.address)).toEqual(["Brno, Česká 1", "Brno, Veveří 2"]);
  });
});

describe("missingFields", () => {
  it("passes a filled form", () => {
    expect(missingFields(state())).toEqual({});
  });

  it("names the empty fields with the keys the server uses", () => {
    const empty = state({
      task: " ",
      vehicles: [],
      timeMode: "by",
      points: [newPoint("a"), { ...newPoint("b"), address: "B", ownTime: true, timeMode: "at" }],
    });
    expect(missingFields(empty)).toEqual({
      task: "required",
      vehicles: "required",
      timeAt: "required",
      "route.0.address": "required",
      "route.1.timeAt": "required",
    });
  });

  it("does not ask for an address at a client point", () => {
    expect(missingFields(state({ points: [newPoint("a", "11111111-1111-4111-8111-111111111111")] }))).toEqual({});
  });
});

describe("route editing", () => {
  it("adds a stop before the last point: the route still ends at «Куда»", () => {
    const keys = (points: { key: string }[]) => points.map((point) => point.key);
    expect(keys(addPoint(state().points, newPoint("c")))).toEqual(["a", "c", "b"]);
    expect(keys(addPoint([newPoint("a")], newPoint("b")))).toEqual(["a", "b"]);
  });

  it("stops at ten points", () => {
    const ten = Array.from({ length: 10 }, (_, i) => newPoint(String(i)));
    expect(addPoint(ten, newPoint("x"))).toHaveLength(10);
  });

  it("removes a point but keeps at least one", () => {
    expect(removePoint(state().points, "a").map((point) => point.key)).toEqual(["b"]);
    expect(removePoint([newPoint("a")], "a")).toHaveLength(1);
  });
});
