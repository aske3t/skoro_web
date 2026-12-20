import { z } from "zod";

// Доплаты (ADR-0008 §3): общий необязательный блок `tariff_params.extras` у любого вида тарифа.
// Пока одна доплата — комиссия за выкуп (§4); новые (фургон, ожидание) добавляются сюда же.

const extrasSchema = z
  .strictObject({
    buyoutFee: z.number().nonnegative().optional(),
    /** Сколько курьер может заплатить за клиента в точке: защищает деньги курьера и компании. */
    buyoutLimit: z.number().positive().optional(),
  })
  // Комиссия без лимита открыла бы выкуп на любую сумму, лимит без комиссии ничего не включает.
  .refine((extras) => (extras.buyoutFee === undefined) === (extras.buyoutLimit === undefined));

/** Что из доплат доступно клиенту. `buyout: null` — выкупа в этом тарифе нет. */
export type TariffExtras = { buyout: { fee: number; limit: number } | null };

/** Параметры тарифа без доплат и сами доплаты; `null` — доплаты заполнены с ошибкой. */
export function splitExtras(rawParams: unknown): { params: unknown; extras: TariffExtras } | null {
  if (!rawParams || typeof rawParams !== "object" || Array.isArray(rawParams) || !("extras" in rawParams)) {
    return { params: rawParams, extras: { buyout: null } };
  }
  const { extras: rawExtras, ...params } = rawParams as Record<string, unknown>;
  const parsed = extrasSchema.safeParse(rawExtras);
  if (!parsed.success) return null;

  const { buyoutFee, buyoutLimit } = parsed.data;
  const buyout = buyoutFee !== undefined && buyoutLimit !== undefined ? { fee: buyoutFee, limit: buyoutLimit } : null;
  return { params, extras: { buyout } };
}
