import { listOrderMedia, mediaLink } from "../orders/media.ts";
import type { PriceDeal } from "../orders/price-state.ts";
import { loadOrderView, type OrderStatus, type OrderView } from "../orders/status.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { messageLink } from "../telegram/order-admin.ts";

// Заказ на странице админки `/tg/admin/orders/[id]` (ADR-0008 §6): всё, чтобы назначить договорную
// цену или подтвердить её за клиента. Отдаётся только из Server Action после проверки админа.

/** Ссылки на фото и видео на странице живут час: страницу открывают заново. */
const PAGE_MEDIA_TTL_S = 60 * 60;

export type OrderAdminView = {
  id: string;
  number: number | null;
  optionName: string;
  clientId: string | null;
  clientName: string;
  contactName: string;
  contactPhone: string | null;
  summary: { label: string; value: string }[];
  paymentMethod: string;
  createdAt: string;
  status: OrderStatus;
  cancelledAt: string | null;
  /** `client` / `admin`; `null` — не отменён. */
  cancelledBy: string | null;
  /** Согласованная цена; до согласования пуста. */
  price: number | null;
  deal: PriceDeal;
  /** Имена из `telegram_users`: кто назначил и кто подтвердил; `null` — бот имени не знает. */
  setByName: string | null;
  confirmedByName: string | null;
  photoUrl: string | null;
  videoUrl: string | null;
  /** Карточка в группе курьеров (супергруппа); `null` — карточки нет или ссылку не построить. */
  cardUrl: string | null;
};

type TelegramUser = { telegram_user_id: number; first_name: string | null; last_name: string | null; username: string | null };

async function loadNames(db: AdminClient, ids: number[]): Promise<Map<number, string>> {
  const names = new Map<number, string>();
  if (ids.length === 0) return names;
  const { data, error } = await db
    .from("telegram_users")
    .select("telegram_user_id, first_name, last_name, username")
    .in("telegram_user_id", ids)
    .returns<TelegramUser[]>();
  if (error) throw error;
  for (const user of data) {
    const full = [user.first_name, user.last_name].filter(Boolean).join(" ").trim();
    const name = full || (user.username ? `@${user.username}` : "");
    if (name) names.set(user.telegram_user_id, name);
  }
  return names;
}

/** `view` — уже загруженный заказ, чтобы не читать его второй раз. */
export async function loadOrderAdminView(db: AdminClient, orderId: string, view?: OrderView | null): Promise<OrderAdminView | null> {
  const order = view ?? (await loadOrderView(db, orderId));
  if (!order) return null;

  const deal = order.priceDeal;
  const people = [deal.setByTgId, deal.confirmedByTgId].filter((id): id is number => id !== null);
  const [extra, names, media] = await Promise.all([
    db.from("orders").select("client_id, created_at").eq("id", orderId).maybeSingle(),
    loadNames(db, [...new Set(people)]),
    listOrderMedia(db, orderId),
  ]);
  if (extra.error) throw extra.error;

  const link = (kind: string) => {
    const file = media.find((m) => m.kind === kind);
    return file ? mediaLink(db, file.path, PAGE_MEDIA_TTL_S) : Promise.resolve(null);
  };
  const [photoUrl, videoUrl] = await Promise.all([link("photo"), link("video")]);

  return {
    id: order.id,
    number: order.number,
    optionName: order.optionName,
    clientId: extra.data?.client_id ?? null,
    clientName: order.clientName,
    contactName: order.contactName,
    contactPhone: order.contactPhone,
    summary: order.summary.map(({ label, value }) => ({ label, value })),
    paymentMethod: order.paymentMethod,
    createdAt: extra.data?.created_at ?? "",
    status: order.status,
    cancelledAt: order.cancelledAt,
    cancelledBy: order.cancelledBy,
    price: order.total,
    deal,
    setByName: deal.setByTgId !== null ? (names.get(deal.setByTgId) ?? null) : null,
    confirmedByName: deal.confirmedByTgId !== null ? (names.get(deal.confirmedByTgId) ?? null) : null,
    photoUrl,
    videoUrl,
    cardUrl: messageLink(order.tgChatId, order.tgMessageId),
  };
}
