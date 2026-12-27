import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, ok } from "@/test-utils/fake-supabase";

vi.mock("../orders/status.ts", () => ({ loadOrderView: vi.fn() }));
vi.mock("../orders/media.ts", () => ({ listOrderMedia: vi.fn(async () => []), mediaLink: vi.fn() }));

import { listOrderMedia, mediaLink } from "../orders/media";
import { FIXED_PRICE_DEAL } from "../orders/price-state";
import { loadOrderView, type OrderView } from "../orders/status";
import { loadOrderAdminView } from "./order-view";

const ORDER_ID = "44444444-4444-4444-8444-444444444444";
const VIEW = {
  id: ORDER_ID,
  number: 30,
  optionName: "Поездка на склад",
  clientName: "Клиент А",
  contactName: "Анна",
  contactPhone: "+420777000111",
  summary: [{ field: "task", label: "Что сделать", value: "Забрать коробки" }],
  paymentMethod: "invoice",
  status: "new",
  cancelledAt: null,
  cancelledBy: null,
  total: 450,
  tgChatId: -1001234567890,
  tgMessageId: 55,
  priceDeal: {
    ...FIXED_PRICE_DEAL,
    state: "agreed",
    offered: 450,
    setByTgId: 100,
    setAt: "2026-12-27T11:30:00+00:00",
    confirmedBy: "admin",
    confirmedByTgId: 101,
    confirmedAt: "2026-12-27T11:40:00+00:00",
  },
} as OrderView;

afterEach(() => vi.clearAllMocks());

describe("loadOrderAdminView", () => {
  it("adds who set and agreed the price, the files and the card link", async () => {
    vi.mocked(loadOrderView).mockResolvedValue(VIEW);
    vi.mocked(listOrderMedia).mockResolvedValue([{ kind: "photo", path: "c/p.jpg", size: 1 }]);
    vi.mocked(mediaLink).mockResolvedValue("https://signed/c/p.jpg");
    const { db, queries } = fakeSupabase([
      ok({ client_id: "client-1", created_at: "2026-12-27T11:00:00+00:00" }),
      ok([
        { telegram_user_id: 100, first_name: "Анна", last_name: "Н", username: null },
        { telegram_user_id: 101, first_name: null, last_name: null, username: "petr" },
      ]),
    ]);

    expect(await loadOrderAdminView(db, ORDER_ID)).toEqual({
      id: ORDER_ID,
      number: 30,
      optionName: "Поездка на склад",
      clientId: "client-1",
      clientName: "Клиент А",
      contactName: "Анна",
      contactPhone: "+420777000111",
      summary: [{ label: "Что сделать", value: "Забрать коробки" }],
      paymentMethod: "invoice",
      createdAt: "2026-12-27T11:00:00+00:00",
      status: "new",
      cancelledAt: null,
      cancelledBy: null,
      price: 450,
      deal: VIEW.priceDeal,
      setByName: "Анна Н",
      confirmedByName: "@petr",
      photoUrl: "https://signed/c/p.jpg",
      videoUrl: null,
      cardUrl: "https://t.me/c/1234567890/55",
    });
    expect(queries[1]).toContainEqual(["in", "telegram_user_id", [100, 101]]);
    // Ссылка на файл на странице живёт час.
    expect(mediaLink).toHaveBeenCalledWith(db, "c/p.jpg", 3600);
  });

  it("does not look up names nobody acted under, and reuses a loaded order", async () => {
    const waiting = { ...VIEW, priceDeal: FIXED_PRICE_DEAL } as OrderView;
    const { db, queries } = fakeSupabase([ok({ client_id: null, created_at: "2026-12-27T11:00:00+00:00" })]);
    const view = await loadOrderAdminView(db, ORDER_ID, waiting);
    expect(view?.setByName).toBeNull();
    expect(queries).toHaveLength(1);
    expect(loadOrderView).not.toHaveBeenCalled();
  });

  it("gives null for a missing order", async () => {
    vi.mocked(loadOrderView).mockResolvedValue(null);
    expect(await loadOrderAdminView(fakeSupabase([]).db, ORDER_ID)).toBeNull();
  });
});
