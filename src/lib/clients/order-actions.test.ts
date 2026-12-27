import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { argsOf, fakeSupabase, ok, type QueryResult } from "@/test-utils/fake-supabase";
import { signInitData } from "@/test-utils/telegram-init-data";

vi.mock("server-only", () => ({}));
vi.mock("../supabase/admin.ts", () => ({ createAdminClient: vi.fn() }));
vi.mock("./order-view.ts", () => ({ loadOrderAdminView: vi.fn() }));
vi.mock("../orders/status.ts", () => ({ loadOrderView: vi.fn() }));
vi.mock("../telegram/order-price-client.ts", () => ({ notifyClientAboutPrice: vi.fn() }));
vi.mock("../telegram/price-effects.ts", () => ({ afterPriceAgreed: vi.fn(async () => {}) }));
vi.mock("../telegram/order-notify.ts", () => ({ notifyClientAboutOrder: vi.fn() }));
// Вне запроса Next `after` недоступен: в тесте работа «после ответа» выполняется сразу.
vi.mock("next/server", () => ({ after: (work: () => unknown) => work() }));

import type { OrderView } from "../orders/status";
import { loadOrderView } from "../orders/status";
import { createAdminClient } from "../supabase/admin";
import { notifyClientAboutOrder } from "../telegram/order-notify";
import { notifyClientAboutPrice } from "../telegram/order-price-client";
import { afterPriceAgreed } from "../telegram/price-effects";
import { cancelOrderBeforePrice, confirmOrderPrice, loadOrder, setOrderPrice } from "./order-actions";
import { loadOrderAdminView, type OrderAdminView } from "./order-view";

const SERVICE_TOKEN = "654321:service-test-token";
const ADMIN = { id: 100, first_name: "Анна" };
const ORDER_ID = "44444444-4444-4444-8444-444444444444";
const SET_AT = "2026-12-27T11:30:00.123+00:00";
const STAMP = Date.parse(SET_AT);
const VIEW = { id: ORDER_ID, number: 30 } as OrderView;
const ADMIN_VIEW = { id: ORDER_ID, number: 30 } as OrderAdminView;

const initData = () =>
  signInitData({ auth_date: String(Math.floor(Date.now() / 1000) - 60), user: JSON.stringify(ADMIN) }, SERVICE_TOKEN);

function useDb(results: QueryResult[]) {
  const fake = fakeSupabase(results);
  vi.mocked(createAdminClient).mockReturnValue(fake.db);
  return fake;
}

beforeEach(() => {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", SERVICE_TOKEN);
  vi.stubEnv("TELEGRAM_ADMIN_IDS", "100");
  vi.mocked(loadOrderView).mockResolvedValue(VIEW);
  vi.mocked(loadOrderAdminView).mockResolvedValue(ADMIN_VIEW);
  vi.mocked(notifyClientAboutPrice).mockResolvedValue({ telegram: "sent", email: "skipped" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("loadOrder", () => {
  it("answers not_found to a bad id without reading", async () => {
    useDb([]);
    expect(await loadOrder(initData(), "1 or 1=1")).toEqual({ status: "error", code: "not_found" });
    expect(loadOrderAdminView).not.toHaveBeenCalled();
  });

  it("gives the order, or not_found", async () => {
    useDb([]);
    expect(await loadOrder(initData(), ORDER_ID)).toEqual({ status: "ok", order: ADMIN_VIEW });
    vi.mocked(loadOrderAdminView).mockResolvedValue(null);
    expect(await loadOrder(initData(), ORDER_ID)).toEqual({ status: "error", code: "not_found" });
  });
});

describe("setOrderPrice", () => {
  it("sets the price as this admin, sends it to the client and says whether it arrived", async () => {
    const { db, queries } = useDb([ok({ id: ORDER_ID })]);
    expect(await setOrderPrice(initData(), ORDER_ID, { price: "450", note: "С ожиданием" })).toEqual({
      status: "ok",
      order: ADMIN_VIEW,
      changed: true,
      delivery: { telegram: "sent", email: "skipped" },
    });
    expect(argsOf(queries[0], "update")?.[0]).toMatchObject({ price_offered: 450, price_note: "С ожиданием", price_set_by_tg_id: 100 });
    expect(notifyClientAboutPrice).toHaveBeenCalledWith(db, VIEW, "offer");
    expect(loadOrderAdminView).toHaveBeenCalledWith(db, ORDER_ID, VIEW);
  });

  it("returns field errors without writing", async () => {
    const { queries } = useDb([]);
    expect(await setOrderPrice(initData(), ORDER_ID, { price: "сто" })).toEqual({
      status: "error",
      code: "validation",
      fieldErrors: { price: "invalid" },
    });
    expect(queries).toEqual([]);
  });

  it("shows the order as it is when the price can no longer be set", async () => {
    useDb([ok(null), ok({ id: ORDER_ID })]);
    expect(await setOrderPrice(initData(), ORDER_ID, { price: "450" })).toEqual({ status: "ok", order: ADMIN_VIEW, changed: false });
    expect(notifyClientAboutPrice).not.toHaveBeenCalled();
  });
});

describe("confirmOrderPrice", () => {
  const offered = { number: 30, status: "new", price_state: "awaiting_confirmation", price: null, price_offered: 450, price_set_at: SET_AT };

  it("agrees the price for the client and hands the order on after the answer", async () => {
    const { db, queries } = useDb([ok(offered), ok({ id: ORDER_ID })]);
    expect(await confirmOrderPrice(initData(), ORDER_ID, STAMP)).toEqual({ status: "ok", order: ADMIN_VIEW, changed: true });
    expect(argsOf(queries[1], "update")?.[0]).toMatchObject({ price_confirmed_by: "admin", price_confirmed_by_tg_id: 100, price: 450 });
    expect(afterPriceAgreed).toHaveBeenCalledWith(db, ORDER_ID, "Анна");
  });

  it("does not confirm a price changed after the admin saw it", async () => {
    useDb([ok({ ...offered, price_set_at: "2026-12-27T11:50:00+00:00" })]);
    expect(await confirmOrderPrice(initData(), ORDER_ID, STAMP)).toEqual({ status: "ok", order: ADMIN_VIEW, changed: false });
    expect(afterPriceAgreed).not.toHaveBeenCalled();
  });

  it("answers not_found to a damaged stamp", async () => {
    useDb([]);
    expect(await confirmOrderPrice(initData(), ORDER_ID, Number.NaN)).toEqual({ status: "error", code: "not_found" });
  });
});

describe("cancelOrderBeforePrice", () => {
  it("cancels as this admin and tells the client", async () => {
    const { db, queries } = useDb([ok({ id: ORDER_ID })]);
    expect(await cancelOrderBeforePrice(initData(), ORDER_ID)).toEqual({ status: "ok", order: ADMIN_VIEW, changed: true });
    expect(argsOf(queries[0], "update")?.[0]).toMatchObject({ status: "cancelled", cancelled_by: "admin", handled_by_tg_id: 100 });
    await vi.waitFor(() => expect(notifyClientAboutOrder).toHaveBeenCalledWith(db, VIEW, "cancelled"));
  });

  it("does not cancel an agreed order", async () => {
    useDb([ok(null), ok({ id: ORDER_ID })]);
    expect(await cancelOrderBeforePrice(initData(), ORDER_ID)).toEqual({ status: "ok", order: ADMIN_VIEW, changed: false });
    expect(notifyClientAboutOrder).not.toHaveBeenCalled();
  });
});
