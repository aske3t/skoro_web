import type { ServiceFormKind } from "@/lib/clients/constants";
import type { PointRoles } from "@/lib/options/points";
import { emptyOption, type NewClientState } from "./new-client-state";

/** Форма «➕ Услуга» как введена. Разбирает её сервер (`parseNewService`). */
export type ServiceState = {
  /** Вид формы: у «Задачи» (P-62) ни тарифа, ни ролей точек — цену назначает менеджер. */
  formKind: ServiceFormKind;
  name: string;
  /** Роли точек в этой услуге (P-59): одна точка в разных услугах бывает «Откуда» и «Куда». */
  points: PointRoles;
  option: NewClientState["option"];
};

export type PointRole = keyof PointRoles;

export const initialServiceState = (): ServiceState => ({
  formKind: "city_delivery",
  name: "",
  points: { pickup: [], delivery: [] },
  option: emptyOption(),
});

/** Роль точки в услуге. Снятая роль уносит то, что на неё ссылалось: цены точки и выбор «по умолчанию». */
export function withPointRole(state: ServiceState, id: string, role: PointRole, on: boolean): ServiceState {
  const others = state.points[role].filter((pointId) => pointId !== id);
  const points = { ...state.points, [role]: on ? [...others, id] : others };
  if (on) return { ...state, points };

  const option =
    role === "pickup"
      ? {
          ...state.option,
          pickupLocationId: state.option.pickupLocationId === id ? "" : state.option.pickupLocationId,
          locationPrices: Object.fromEntries(Object.entries(state.option.locationPrices).filter(([key]) => key !== id)),
        }
      : { ...state.option, deliveryLocationId: state.option.deliveryLocationId === id ? "" : state.option.deliveryLocationId };
  return { ...state, points, option };
}

/** Точки для полей тарифа — с ролями этой услуги вместо типа самой точки. */
export function withRoles<L extends { id: string; isPickup: boolean; isDropoff: boolean }>(
  locations: readonly L[],
  points: PointRoles,
): L[] {
  return locations.map((location) => ({
    ...location,
    isPickup: points.pickup.includes(location.id),
    isDropoff: points.delivery.includes(location.id),
  }));
}
