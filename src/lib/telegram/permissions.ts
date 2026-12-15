/** Telegram user id из списка через запятую (`TELEGRAM_ADMIN_IDS`, `TELEGRAM_COURIER_IDS`). Мусор пропускается. */
export function parseAdminIds(raw: string | undefined): Set<number> {
  const ids = new Set<number>();
  for (const part of (raw ?? "").split(",")) {
    const trimmed = part.trim();
    if (!/^\d+$/.test(trimmed)) continue;
    const id = Number(trimmed);
    if (Number.isSafeInteger(id) && id > 0) ids.add(id);
  }
  return ids;
}

export function isAdmin(userId: number | undefined, rawAdminIds: string | undefined): boolean {
  if (userId === undefined) return false;
  return parseAdminIds(rawAdminIds).has(userId);
}

/** Env читается при вызове, а не при загрузке модуля. */
export function isAdminFromEnv(userId: number | undefined): boolean {
  return isAdmin(userId, process.env.TELEGRAM_ADMIN_IDS);
}

/** Роль в служебном боте (ADR-0005 §4): админ может всё, курьер — принять, отказаться, доставить свой заказ. */
export type StaffRole = "admin" | "courier";

export function staffRole(
  userId: number | undefined,
  rawAdminIds: string | undefined,
  rawCourierIds: string | undefined,
): StaffRole | null {
  if (userId === undefined) return null;
  if (parseAdminIds(rawAdminIds).has(userId)) return "admin";
  if (parseAdminIds(rawCourierIds).has(userId)) return "courier";
  return null;
}

export function staffRoleFromEnv(userId: number | undefined): StaffRole | null {
  return staffRole(userId, process.env.TELEGRAM_ADMIN_IDS, process.env.TELEGRAM_COURIER_IDS);
}
