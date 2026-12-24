import { z } from "zod";
import { ADDRESS_MAX, DELIVERY_AT_INPUT_MAX } from "../../leads/constants.ts";
import { optionalText, type FieldErrorCode } from "../../leads/schema.ts";
import { formatPragueDateTime, parsePragueLocal } from "../../orders/prague-time.ts";
import {
  POINT_CONTACT_MAX,
  routePointLabel,
  ROUTE_POINTS_MAX,
  TASK_FIELDS,
  TASK_LABELS,
  TASK_TEXT_MAX,
  TASK_TIME_MODES,
  VEHICLE_LABEL,
  VEHICLES,
  type Vehicle,
} from "./constants.ts";
import type { FormKind, FormSummaryLine } from "./types.ts";

// «Задача» (P-62): описание работы, маршрут из точек, машины и время. Цены в форме нет: её назначает
// менеджер (тариф `quote`). Ошибки — коды; у точки маршрута ключ вида `route.1.address`.

export type TaskTime = { mode: "asap" } | { mode: "at" | "by"; at: Date };

export type TaskPoint = {
  /** Точка клиента или `null` — адрес введён. */
  locationId: string | null;
  /** Название точки клиента; дописывает заказ (`attachLocations`). У введённого адреса — `null`. */
  locationName: string | null;
  /** Введённый адрес; у точки клиента — её адрес после `attachLocations`, до него — `null`. */
  address: string | null;
  /** Кто встретит, телефон. */
  contact: string | null;
  /** Своё время точки; `null` — общее время задачи. */
  time: TaskTime | null;
};

export type TaskValues = {
  task: string;
  points: TaskPoint[];
  vehicles: Vehicle[];
  time: TaskTime;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Сырой JSON маршрута: десять точек с запасом на экранирование. */
const ROUTE_INPUT_MAX = 20_000;
const POINT_INPUT_MAX = 1000;

type Fail = (path: string, message: FieldErrorCode) => void;

const rawText = z.string().max(POINT_INPUT_MAX).optional();
const rawPointSchema = z.object({
  locationId: rawText,
  address: rawText,
  contact: rawText,
  timeMode: rawText,
  timeAt: rawText,
});

const isTimeMode = (value: string): value is TaskTime["mode"] => (TASK_TIME_MODES as readonly string[]).includes(value);

/** Время по режиму и полю даты; ошибка — по ключам `modeKey` и `atKey`. */
function readTime(mode: string, local: string, keys: { mode: string; at: string }, fail: Fail): TaskTime | null {
  if (!isTimeMode(mode)) {
    fail(keys.mode, "invalid");
    return null;
  }
  if (mode === "asap") return { mode };
  if (!local) {
    fail(keys.at, "required");
    return null;
  }
  const at = parsePragueLocal(local);
  if (!at) fail(keys.at, "invalid");
  return at ? { mode, at } : null;
}

function readPoint(raw: unknown, i: number, fail: Fail): TaskPoint | null {
  const parsed = rawPointSchema.safeParse(raw);
  if (!parsed.success) {
    fail(`route.${i}`, "invalid");
    return null;
  }
  const key = (field: string) => `route.${i}.${field}`;
  const text = (value: string | undefined) => value?.trim() ?? "";
  const { locationId: rawId, address: rawAddress, contact: rawContact, timeMode, timeAt } = parsed.data;

  const locationId = text(rawId).toLowerCase() || null;
  if (locationId && !UUID_RE.test(locationId)) fail(key("locationId"), "invalid");

  const address = text(rawAddress);
  if (!locationId && !address) fail(key("address"), "required");
  else if (!locationId && Array.from(address).length > ADDRESS_MAX) fail(key("address"), "too_long");

  const contact = text(rawContact);
  if (Array.from(contact).length > POINT_CONTACT_MAX) fail(key("contact"), "too_long");

  const ownTime = text(timeMode);
  const time = ownTime ? readTime(ownTime, text(timeAt), { mode: key("timeMode"), at: key("timeAt") }, fail) : null;

  // Выбрана точка — введённый адрес не используется: адрес возьмётся из точки.
  return { locationId, locationName: null, address: locationId ? null : address, contact: contact || null, time };
}

function readRoute(json: string, fail: Fail): TaskPoint[] {
  if (!json.trim()) {
    fail("route", "required");
    return [];
  }
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    fail("route", "invalid");
    return [];
  }
  if (!Array.isArray(raw) || raw.length > ROUTE_POINTS_MAX) {
    fail("route", "invalid");
    return [];
  }
  if (raw.length === 0) {
    fail("route", "required");
    return [];
  }
  return raw.flatMap((point, i) => readPoint(point, i, fail) ?? []);
}

function readVehicles(list: string, fail: Fail): Vehicle[] {
  const names = list.split(",").map((name) => name.trim()).filter(Boolean);
  if (names.length === 0) {
    fail("vehicles", "required");
    return [];
  }
  if (!names.every((name) => (VEHICLES as readonly string[]).includes(name))) {
    fail("vehicles", "invalid");
    return [];
  }
  // В порядке списка VEHICLES, без повторов: «легковая, грузовая» в карточке всегда в одном порядке.
  return VEHICLES.filter((vehicle) => names.includes(vehicle));
}

const schema = z
  .object({
    task: optionalText(TASK_TEXT_MAX),
    route: z.string().max(ROUTE_INPUT_MAX, { error: "invalid" }).default(""),
    vehicles: z.string().max(100, { error: "invalid" }).default(""),
    timeMode: z.string().max(10, { error: "invalid" }).default("asap"),
    timeAt: optionalText(DELIVERY_AT_INPUT_MAX),
  })
  .transform((form, ctx): TaskValues => {
    const fail: Fail = (path, message) => ctx.addIssue({ code: "custom", message, path: [path] });
    if (!form.task) fail("task", "required");
    const points = readRoute(form.route, fail);
    const vehicles = readVehicles(form.vehicles, fail);
    const time = readTime(form.timeMode, form.timeAt ?? "", { mode: "timeMode", at: "timeAt" }, fail);
    return { task: form.task ?? "", points, vehicles, time: time ?? { mode: "asap" } };
  });

// Снимок из `orders.form_data`: те же значения, время — строкой ISO. Лишние поля (слот, оплата —
// их дописывает заказ) не мешают.
const snapshotTime = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("asap") }),
  z.object({ mode: z.enum(["at", "by"]), at: z.iso.datetime() }),
]);
const readSnapshotTime = (time: z.output<typeof snapshotTime>): TaskTime =>
  time.mode === "asap" ? { mode: "asap" } : { mode: time.mode, at: new Date(time.at) };

const snapshotSchema = z
  .object({
    task: z.string(),
    points: z
      .array(
        z.object({
          locationId: z.string().nullable(),
          locationName: z.string().nullable(),
          address: z.string().nullable(),
          contact: z.string().nullable(),
          time: snapshotTime.nullable(),
        }),
      )
      .min(1),
    vehicles: z.array(z.enum(VEHICLES)),
    time: snapshotTime,
  })
  .transform(
    (s): TaskValues => ({
      ...s,
      points: s.points.map((point) => ({ ...point, time: point.time && readSnapshotTime(point.time) })),
      time: readSnapshotTime(s.time),
    }),
  );

const snapshotOfTime = (time: TaskTime) => (time.mode === "asap" ? time : { mode: time.mode, at: time.at.toISOString() });

/** «как можно скорее», «к 24.12.2026, 15:00», «до 24.12.2026, 18:00». */
function timeText(time: TaskTime): string {
  return time.mode === "asap" ? TASK_LABELS.asap : `${TASK_LABELS[time.mode]} ${formatPragueDateTime(time.at)}`;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const placeOf = (point: TaskPoint) =>
  point.locationName ? `${point.locationName}, ${point.address ?? ""}` : (point.address ?? "");

export const task: FormKind<TaskValues> = {
  fields: TASK_FIELDS,
  schema,
  defaultsSchema: z.strictObject({}),
  toTariffRequest(_values, slotSlug) {
    return { slotSlug, locationId: null };
  },
  summarize(values) {
    const lines: FormSummaryLine[] = [{ field: "task", label: TASK_LABELS.task, value: values.task }];
    values.points.forEach((point, i) => {
      const parts = [placeOf(point), point.contact, point.time && timeText(point.time)].filter(Boolean);
      lines.push({ field: "point", label: routePointLabel(i, values.points.length), value: parts.join(" · ") });
    });
    lines.push(
      { field: "time", label: TASK_LABELS.time, value: capitalize(timeText(values.time)) },
      { field: "vehicles", label: TASK_LABELS.vehicles, value: values.vehicles.map((v) => VEHICLE_LABEL[v]).join(", ") },
    );
    return lines;
  },
  // Срок заказа — самое раннее время, если ни одна точка не «как можно скорее»; иначе заказ срочный.
  deliveryAt(values) {
    const times = values.points.map((point) => point.time ?? values.time);
    if (times.some((time) => time.mode === "asap")) return null;
    const dates = times.flatMap((time) => (time.mode === "asap" ? [] : [time.at.getTime()]));
    return new Date(Math.min(...dates));
  },
  pickupLocationId() {
    return null;
  },
  deliveryLocationId() {
    return null;
  },
  orderColumns(values) {
    const first = values.points[0];
    const last = values.points[values.points.length - 1];
    return {
      fromAddress: first ? (first.address ?? "") : "",
      toAddress: last ? (last.address ?? "") : "",
      recipientContact: null,
      comment: values.task,
    };
  },
  buyout() {
    return null;
  },
  snapshot(values) {
    return {
      task: values.task,
      points: values.points.map((point) => ({ ...point, time: point.time && snapshotOfTime(point.time) })),
      vehicles: values.vehicles,
      time: snapshotOfTime(values.time),
    };
  },
  fromSnapshot(snapshot) {
    const parsed = snapshotSchema.safeParse(snapshot);
    return parsed.success ? parsed.data : null;
  },
  attachLocations(values, locations) {
    const fieldErrors: Record<string, FieldErrorCode> = {};
    const points = values.points.map((point, i) => {
      if (!point.locationId) return point;
      const location = locations.find((l) => l.id === point.locationId);
      if (!location) {
        fieldErrors[`route.${i}.locationId`] = "invalid";
        return point;
      }
      return { ...point, locationName: location.name, address: location.address };
    });
    return Object.keys(fieldErrors).length > 0 ? { ok: false, fieldErrors } : { ok: true, values: { ...values, points } };
  },
  checkTimes(values, now) {
    const errors: Record<string, FieldErrorCode> = {};
    const isPast = (time: TaskTime | null) => time !== null && time.mode !== "asap" && time.at.getTime() <= now.getTime();
    if (isPast(values.time)) errors.timeAt = "past";
    values.points.forEach((point, i) => {
      if (isPast(point.time)) errors[`route.${i}.timeAt`] = "past";
    });
    return errors;
  },
};
