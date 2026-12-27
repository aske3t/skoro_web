const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID_RE = new RegExp(`^${UUID}$`, "i");
const LEAD_RE = new RegExp(`^lead_(${UUID})$`, "i");
const ORDER_RE = new RegExp(`^order_(${UUID})$`, "i");

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Заявка из параметра прямой ссылки `startapp=lead_<uuid>`; `null` — открыли без заявки. */
export function parseLeadStart(startParam: string | null): string | null {
  return LEAD_RE.exec(startParam ?? "")?.[1].toLowerCase() ?? null;
}

/** Заказ из `startapp=order_<uuid>` — кнопка «Открыть заказ» у «Нужна цена» (ADR-0008 §6). */
export function parseOrderStart(startParam: string | null): string | null {
  return ORDER_RE.exec(startParam ?? "")?.[1].toLowerCase() ?? null;
}
