// Без zod: поля формы нужны клиентским компонентам Mini App, схема живёт в city-delivery.ts.
export type FormFieldType =
  | "location"
  | "address"
  | "text"
  | "phone"
  | "delivery_mode"
  | "datetime"
  | "textarea"
  | "photo"
  | "checkbox"
  | "amount"
  | "route"
  | "vehicles"
  | "video";

export type FormField = {
  name: string;
  type: FormFieldType;
  required: boolean;
  label: string;
};

export { DELIVERY_MODES } from "../../leads/constants.ts";

export const CITY_DELIVERY_LABELS = {
  pickup: "Откуда",
  deliveryAddress: "Куда",
  deliveryTime: "Когда доставить",
  recipientName: "Имя получателя",
  recipientPhone: "Телефон получателя",
  comment: "Комментарий по заказу",
  photo: "Фото отправления",
  asap: "Как можно скорее",
  buyout: "Выкуп",
  buyoutAmount: "Сумма к оплате в точке, Kč",
  buyoutOrderRef: "Номер заказа или брони",
} as const;

/** Длина номера заказа или брони у выкупа (ADR-0008 §4). */
export const BUYOUT_ORDER_REF_MAX = 100;

// «Откуда» и «Куда» — точка клиента или адрес: нужно одно из двух, это проверяет схема.
// Точки «Куда» — пункты приёма клиента (своз, P-56).
export const CITY_DELIVERY_FIELDS: readonly FormField[] = [
  { name: "pickupLocationId", type: "location", required: false, label: CITY_DELIVERY_LABELS.pickup },
  { name: "pickupAddress", type: "address", required: false, label: CITY_DELIVERY_LABELS.pickup },
  { name: "deliveryLocationId", type: "location", required: false, label: CITY_DELIVERY_LABELS.deliveryAddress },
  { name: "deliveryAddress", type: "address", required: false, label: CITY_DELIVERY_LABELS.deliveryAddress },
  { name: "recipientName", type: "text", required: false, label: CITY_DELIVERY_LABELS.recipientName },
  { name: "recipientPhone", type: "phone", required: false, label: CITY_DELIVERY_LABELS.recipientPhone },
  { name: "deliveryMode", type: "delivery_mode", required: true, label: CITY_DELIVERY_LABELS.deliveryTime },
  { name: "deliveryAt", type: "datetime", required: false, label: CITY_DELIVERY_LABELS.deliveryTime },
  { name: "comment", type: "textarea", required: false, label: CITY_DELIVERY_LABELS.comment },
  // Выкуп (ADR-0008 §4): галочка видна, только если в тарифе есть комиссия; сумма обязательна при галочке.
  { name: "buyout", type: "checkbox", required: false, label: CITY_DELIVERY_LABELS.buyout },
  { name: "buyoutAmount", type: "amount", required: false, label: CITY_DELIVERY_LABELS.buyoutAmount },
  { name: "buyoutOrderRef", type: "text", required: false, label: CITY_DELIVERY_LABELS.buyoutOrderRef },
  { name: "photo", type: "photo", required: false, label: CITY_DELIVERY_LABELS.photo },
];

// «Задача» (P-62): описание работы, маршрут из точек, машины, время, фото и видео. Цену назначает менеджер.

export const TASK_TEXT_MAX = 2000;
/** Точек в маршруте: от одной (работа по одному адресу) до десяти. */
export const ROUTE_POINTS_MAX = 10;
/** «Кто встретит, телефон» у точки маршрута. */
export const POINT_CONTACT_MAX = 200;

/** Когда: как можно скорее, к сроку (`at`) или до срока (`by`). У точки — своё время или общее. */
export const TASK_TIME_MODES = ["asap", "at", "by"] as const;
export type TaskTimeMode = (typeof TASK_TIME_MODES)[number];

export const VEHICLES = ["car", "truck"] as const;
export type Vehicle = (typeof VEHICLES)[number];

export const VEHICLE_LABEL: Record<Vehicle, string> = { car: "легковая", truck: "грузовая" };

export const TASK_LABELS = {
  task: "Задача",
  route: "Маршрут",
  from: "Откуда",
  to: "Куда",
  single: "Адрес",
  vehicles: "Машина",
  time: "Когда",
  asap: "как можно скорее",
  at: "к",
  by: "до",
  photo: "Фото",
  video: "Видео",
} as const;

/** Подпись точки маршрута: одна — «Адрес», первая — «Откуда», последняя — «Куда», между ними — «Точка N». */
export function routePointLabel(i: number, count: number): string {
  if (count === 1) return TASK_LABELS.single;
  if (i === 0) return TASK_LABELS.from;
  if (i === count - 1) return TASK_LABELS.to;
  return `Точка ${i + 1}`;
}

// Точки маршрута — одним полем JSON: список `{ locationId?, address?, contact?, timeMode?, timeAt? }`.
// Видео — id загруженного файла (`order_media`), его проверяет action.
export const TASK_FIELDS: readonly FormField[] = [
  { name: "task", type: "textarea", required: true, label: TASK_LABELS.task },
  { name: "route", type: "route", required: true, label: TASK_LABELS.route },
  { name: "vehicles", type: "vehicles", required: true, label: TASK_LABELS.vehicles },
  { name: "timeMode", type: "delivery_mode", required: true, label: TASK_LABELS.time },
  { name: "timeAt", type: "datetime", required: false, label: TASK_LABELS.time },
  { name: "photo", type: "photo", required: false, label: TASK_LABELS.photo },
  { name: "videoId", type: "video", required: false, label: TASK_LABELS.video },
];
