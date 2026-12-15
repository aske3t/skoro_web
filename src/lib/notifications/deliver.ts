import type { AdminClient } from "../supabase/admin.ts";

// Отправка уведомления ровно один раз (правило P-30, ADR-0006 §7). Факт хранится в `notifications`:
// строка на пару «событие + канал». Повтор безопасен: уже отправленное не уйдёт второй раз,
// а одновременная отправка из двух запросов отсекается условным захватом попытки.

export type NotificationKey = {
  entity: "lead" | "order";
  entityId: string;
  event: string;
  channel: "telegram" | "email";
};

/** `exhausted` — попыток больше, чем `maxAttempts`: обход перестаёт пробовать (ADR-0006 §9). */
export type DeliveryResult = "sent" | "already_sent" | "failed" | "busy" | "exhausted";

export type DeliveryOptions = { maxAttempts?: number };

const ERROR_MAX = 500;
const UNIQUE_KEY = "entity,entity_id,event,channel";

function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.slice(0, ERROR_MAX);
}

export async function deliverOnce(
  db: AdminClient,
  key: NotificationKey,
  recipient: string,
  send: () => Promise<unknown>,
  now = new Date(),
  options: DeliveryOptions = {},
): Promise<DeliveryResult> {
  const row = { entity: key.entity, entity_id: key.entityId, event: key.event, channel: key.channel };

  const inserted = await db
    .from("notifications")
    .upsert({ ...row, recipient }, { onConflict: UNIQUE_KEY, ignoreDuplicates: true });
  if (inserted.error) throw inserted.error;

  const current = await db
    .from("notifications")
    .select("id, attempts, sent_at")
    .eq("entity", row.entity)
    .eq("entity_id", row.entity_id)
    .eq("event", row.event)
    .eq("channel", row.channel)
    .maybeSingle();
  if (current.error) throw current.error;
  if (!current.data) throw new Error("notification row is missing");
  if (current.data.sent_at) return "already_sent";
  if (options.maxAttempts !== undefined && current.data.attempts >= options.maxAttempts) return "exhausted";

  // Захват попытки: увеличивает счётчик, только если его никто не увеличил раньше нас.
  const claimed = await db
    .from("notifications")
    .update({ attempts: current.data.attempts + 1, recipient })
    .eq("id", current.data.id)
    .eq("attempts", current.data.attempts)
    .is("sent_at", null)
    .select("id")
    .maybeSingle();
  if (claimed.error) throw claimed.error;
  if (!claimed.data) return "busy";

  try {
    await send();
  } catch (error) {
    const failed = await db.from("notifications").update({ last_error: errorText(error) }).eq("id", current.data.id);
    if (failed.error) console.error("[notifications] failure not recorded:", failed.error.message);
    return "failed";
  }

  const done = await db
    .from("notifications")
    .update({ sent_at: now.toISOString(), last_error: null })
    .eq("id", current.data.id);
  // Уведомление ушло; если факт не записался, повтор отправит его ещё раз — это лучше, чем потерять.
  if (done.error) console.error("[notifications] sent but not recorded:", done.error.message);
  return "sent";
}

export type NotificationState = { event: string; channel: string; sentAt: string | null; lastError: string | null };

export async function listNotifications(
  db: AdminClient,
  entity: NotificationKey["entity"],
  entityId: string,
): Promise<NotificationState[]> {
  const { data, error } = await db
    .from("notifications")
    .select("event, channel, sent_at, last_error")
    .eq("entity", entity)
    .eq("entity_id", entityId);
  if (error) throw error;
  return data.map((n) => ({ event: n.event, channel: n.channel, sentAt: n.sent_at, lastError: n.last_error }));
}
