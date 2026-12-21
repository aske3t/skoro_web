import { z } from "zod";

// Роли точек в услуге (P-59, решение владельца): одна точка в «Доставке по городу» — «Откуда»,
// а в «Заборе» — «Куда». Роли лежат в `client_options.form_defaults.points`. Нет их — действует
// тип самой точки (`is_pickup` / `is_dropoff`, P-56): так работает услуга, заведённая вместе с клиентом.

export type PointRoles = { pickup: string[]; delivery: string[] };

export const pointRolesSchema = z.strictObject({
  pickup: z.array(z.uuid()).max(100),
  delivery: z.array(z.uuid()).max(100),
});

const hasRoles = (formDefaults: unknown): formDefaults is { points: unknown } =>
  !!formDefaults && typeof formDefaults === "object" && "points" in formDefaults;

/** Роли из настроек услуги; `null` — своих ролей у услуги нет или они не читаются. */
export function pointRolesOf(formDefaults: unknown): PointRoles | null {
  if (!hasRoles(formDefaults)) return null;
  const parsed = pointRolesSchema.safeParse(formDefaults.points);
  return parsed.success ? parsed.data : null;
}

/**
 * Точки клиента в этой услуге: «Откуда» — `isPickup`, «Куда» — `isDropoff`. Точка без роли в услуге
 * в её заказе не предлагается. Битые роли — ни одной точки, только адрес: лучше, чем чужая роль.
 */
export function applyPointRoles<L extends { id: string; isPickup: boolean; isDropoff: boolean }>(
  formDefaults: unknown,
  locations: readonly L[],
): L[] {
  if (!hasRoles(formDefaults)) return [...locations];
  const roles = pointRolesOf(formDefaults);
  if (!roles) return [];
  return locations
    .filter((location) => roles.pickup.includes(location.id) || roles.delivery.includes(location.id))
    .map((location) => ({
      ...location,
      isPickup: roles.pickup.includes(location.id),
      isDropoff: roles.delivery.includes(location.id),
    }));
}
