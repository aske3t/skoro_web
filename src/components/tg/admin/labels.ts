// Подписи значений из БД. Неизвестное значение показывается как есть.
export const TYPE_LABEL: Record<string, string> = { company: "Компания", person: "Частное лицо" };
export const PAYMENT_LABEL: Record<string, string> = { invoice: "По счёту", cash: "Наличными" };
/** Обычный статус `active` не подписывается. */
export const CLIENT_STATUS_LABEL: Record<string, string> = { blocked: "Заблокирован", pending: "Не активирован" };
export const CONTACT_STATUS_LABEL: Record<string, string> = { blocked: "Заблокирован" };

/** Тип точки клиента (P-56). */
export function locationKindLabel({ isPickup, isDropoff }: { isPickup: boolean; isDropoff: boolean }): string {
  if (isPickup && isDropoff) return "Забор и приём";
  return isDropoff ? "Пункт приёма" : "Забор";
}
