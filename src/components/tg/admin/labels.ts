// Подписи значений из БД. Неизвестное значение показывается как есть.
export const TYPE_LABEL: Record<string, string> = { company: "Компания", person: "Частное лицо" };
export const PAYMENT_LABEL: Record<string, string> = { invoice: "По счёту", cash: "Наличными" };
/** Обычный статус `active` не подписывается. */
export const CLIENT_STATUS_LABEL: Record<string, string> = { blocked: "Заблокирован", pending: "Не активирован" };
export const CONTACT_STATUS_LABEL: Record<string, string> = { blocked: "Заблокирован" };
