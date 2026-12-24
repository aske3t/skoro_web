import { ROUTE_POINTS_MAX, type TaskTimeMode, type Vehicle } from "@/lib/options/forms/constants";

// Состояние формы «Задача» (P-62) в браузере. Маршрут уходит на сервер одним полем JSON (`route`),
// ключи ошибок — те же, что у сервера (`route.1.address`): обе проверки показываются одинаково.

export type RoutePointState = {
  /** Ключ React: точки добавляются и удаляются в середине маршрута. */
  key: string;
  /** Точка клиента; пусто — «Другой адрес». */
  locationId: string;
  address: string;
  contact: string;
  /** Своё время точки; без него — общее время задачи. */
  ownTime: boolean;
  timeMode: TaskTimeMode;
  timeAt: string;
};

export type TaskFormState = {
  task: string;
  points: RoutePointState[];
  vehicles: Vehicle[];
  timeMode: TaskTimeMode;
  timeAt: string;
};

export const newPoint = (key: string, locationId = ""): RoutePointState => ({
  key,
  locationId,
  address: "",
  contact: "",
  ownTime: false,
  timeMode: "asap",
  timeAt: "",
});

export function routeJson(points: readonly RoutePointState[]): string {
  return JSON.stringify(
    points.map((point) => ({
      ...(point.locationId ? { locationId: point.locationId } : { address: point.address.trim() }),
      ...(point.contact.trim() ? { contact: point.contact.trim() } : {}),
      ...(point.ownTime ? { timeMode: point.timeMode, ...(point.timeMode === "asap" ? {} : { timeAt: point.timeAt }) } : {}),
    })),
  );
}

/** Пустые обязательные поля — до сводки. Остальное (формат, прошлое время) проверяет сервер. */
export function missingFields(state: TaskFormState): Record<string, string> {
  const missing: Record<string, string> = {};
  if (!state.task.trim()) missing.task = "required";
  state.points.forEach((point, i) => {
    if (!point.locationId && !point.address.trim()) missing[`route.${i}.address`] = "required";
    if (point.ownTime && point.timeMode !== "asap" && !point.timeAt) missing[`route.${i}.timeAt`] = "required";
  });
  if (state.vehicles.length === 0) missing.vehicles = "required";
  if (state.timeMode !== "asap" && !state.timeAt) missing.timeAt = "required";
  return missing;
}

/** Новая точка — перед последней: маршрут по-прежнему кончается в «Куда». */
export function addPoint(points: readonly RoutePointState[], point: RoutePointState): RoutePointState[] {
  if (points.length >= ROUTE_POINTS_MAX) return [...points];
  if (points.length < 2) return [...points, point];
  return [...points.slice(0, -1), point, points[points.length - 1]];
}

export function removePoint(points: readonly RoutePointState[], key: string): RoutePointState[] {
  return points.length <= 1 ? [...points] : points.filter((point) => point.key !== key);
}

/** id поля по ключу ошибки: `route.1.address` → `route-1-address`. */
export const fieldId = (key: string) => key.replace(/\./g, "-");
