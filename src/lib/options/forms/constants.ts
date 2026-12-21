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
  | "amount";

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
