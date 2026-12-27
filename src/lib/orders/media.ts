import type { PhotoUpload } from "../leads/photo.ts";
import type { AdminClient } from "../supabase/admin.ts";
import { cutoff } from "./sweep.ts";

// Фото и видео заказа (P-62) в закрытом бакете Storage. Видео браузер загружает сам по одноразовой
// подписанной ссылке: через Server Action 50 МБ не пройдут. Учёт — в `order_media`: по строке сервер
// проверяет, что видео этого контакта, привязывает его к заказу и удаляет файл по сроку.

export const ORDER_MEDIA_BUCKET = "order-media";
/** Лимит бакета (миграция task_orders) и отправки файла ботом. */
export const VIDEO_MAX_BYTES = 50 * 1024 * 1024;
/** Видео с телефона: MP4 (Android), MOV (iPhone), WebM. */
export const VIDEO_EXTENSION: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};
const PHOTO_EXTENSION: Record<PhotoUpload["type"], string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
/** Видео без заказа за сутки на контакт: каждое — до 50 МБ места в Storage. */
export const VIDEO_UPLOADS_PER_DAY = 5;
/** Файл без заказа удаляется через сутки: форму бросили или видео заменили. */
export const ORPHAN_MEDIA_TTL_MS = 24 * 60 * 60_000;
/** Файлы заказа хранятся 30 дней. */
export const MEDIA_TTL_MS = 30 * 24 * 60 * 60_000;
const CLEANUP_LIMIT = 20;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bucket = (db: AdminClient) => db.storage.from(ORDER_MEDIA_BUCKET);

export type VideoUploadResult =
  | { ok: true; mediaId: string; uploadUrl: string }
  | { ok: false; code: "invalid" | "too_large" | "too_many" };

/**
 * Ссылка на загрузку видео: строка учёта, затем подписанная ссылка Storage (действует 2 часа, один
 * файл по одному пути). Тип и размер проверяет и бакет: заявленным здесь браузер верить не обязан.
 */
export async function startVideoUpload(
  db: AdminClient,
  contactId: string,
  file: { type: string; size: number },
  now: Date,
  newId: () => string = () => crypto.randomUUID(),
): Promise<VideoUploadResult> {
  const extension = VIDEO_EXTENSION[file.type];
  if (!extension || !Number.isInteger(file.size) || file.size <= 0) return { ok: false, code: "invalid" };
  if (file.size > VIDEO_MAX_BYTES) return { ok: false, code: "too_large" };

  const recent = await db
    .from("order_media")
    .select("id")
    .eq("contact_id", contactId)
    .is("order_id", null)
    .gt("created_at", cutoff(now, ORPHAN_MEDIA_TTL_MS))
    .limit(VIDEO_UPLOADS_PER_DAY);
  if (recent.error) throw recent.error;
  if (recent.data.length >= VIDEO_UPLOADS_PER_DAY) return { ok: false, code: "too_many" };

  const id = newId();
  const path = `${contactId}/${id}.${extension}`;
  const inserted = await db
    .from("order_media")
    .insert({ id, contact_id: contactId, kind: "video", path, mime: file.type, size: file.size });
  if (inserted.error) throw inserted.error;

  const { data, error } = await bucket(db).createSignedUploadUrl(path);
  if (error) throw error;
  return { ok: true, mediaId: id, uploadUrl: data.signedUrl };
}

/**
 * Видео для заказа: этого контакта, ещё без заказа, не старше суток и действительно загружено.
 * `false` — клиенту «загрузите видео заново».
 */
export async function claimVideo(db: AdminClient, contactId: string, mediaId: string, now: Date): Promise<boolean> {
  if (!UUID_RE.test(mediaId)) return false;

  const { data, error } = await db
    .from("order_media")
    .select("id, path")
    .eq("id", mediaId.toLowerCase())
    .eq("contact_id", contactId)
    .eq("kind", "video")
    .is("order_id", null)
    .gt("created_at", cutoff(now, ORPHAN_MEDIA_TTL_MS))
    .maybeSingle();
  if (error) throw error;
  if (!data) return false;

  const info = await bucket(db).info(data.path);
  return info.error === null;
}

/** Видео — к заказу. Условие `order_id is null`: одно видео не привязать к двум заказам. */
export async function linkMedia(db: AdminClient, mediaId: string, orderId: string): Promise<void> {
  const { error } = await db.from("order_media").update({ order_id: orderId }).eq("id", mediaId.toLowerCase()).is("order_id", null);
  if (error) throw error;
}

/** Фото заказа — в Storage сервером (файл уже проверен по байтам) и в учёт. */
export async function storePhoto(
  db: AdminClient,
  contactId: string,
  orderId: string,
  photo: PhotoUpload,
  newId: () => string = () => crypto.randomUUID(),
): Promise<void> {
  const id = newId();
  const path = `${contactId}/${id}.${PHOTO_EXTENSION[photo.type]}`;
  const uploaded = await bucket(db).upload(path, photo.bytes, { contentType: photo.type });
  if (uploaded.error) throw uploaded.error;

  const { error } = await db.from("order_media").insert({
    id,
    contact_id: contactId,
    order_id: orderId,
    kind: "photo",
    path,
    mime: photo.type,
    size: photo.bytes.byteLength,
  });
  if (error) throw error;
}

/** `size` — байты: Telegram скачивает по ссылке видео до 20 МБ, фото — до 5 МБ. */
export type OrderMedia = { kind: string; path: string; size: number };

export async function listOrderMedia(db: AdminClient, orderId: string): Promise<OrderMedia[]> {
  const { data, error } = await db.from("order_media").select("kind, path, size").eq("order_id", orderId);
  if (error) throw error;
  return data;
}

/** Ссылка на файл для админов; `null` — Storage её не выдал. */
export async function mediaLink(db: AdminClient, path: string, ttlSeconds: number): Promise<string | null> {
  const { data, error } = await bucket(db).createSignedUrl(path, ttlSeconds);
  return error ? null : data.signedUrl;
}

type ExpiredMedia = { id: string; path: string };

/** Что удалить: файлы без заказа старше суток и все файлы старше 30 дней. */
export async function findExpiredMedia(db: AdminClient, now: Date, limit = CLEANUP_LIMIT): Promise<ExpiredMedia[]> {
  const [orphans, old] = await Promise.all([
    db
      .from("order_media")
      .select("id, path")
      .is("order_id", null)
      .lt("created_at", cutoff(now, ORPHAN_MEDIA_TTL_MS))
      .order("created_at")
      .limit(limit),
    db
      .from("order_media")
      .select("id, path")
      .lt("created_at", cutoff(now, MEDIA_TTL_MS))
      .order("created_at")
      .limit(limit),
  ]);
  if (orphans.error) throw orphans.error;
  if (old.error) throw old.error;

  const byId = new Map([...orphans.data, ...old.data].map((row) => [row.id, row]));
  return [...byId.values()];
}

/** Файлы, затем строки. Сбой Storage оставляет строки: следующий обход попробует снова. */
export async function removeMedia(db: AdminClient, rows: readonly ExpiredMedia[]): Promise<void> {
  if (rows.length === 0) return;
  const removed = await bucket(db).remove(rows.map((row) => row.path));
  if (removed.error) throw removed.error;

  const { error } = await db
    .from("order_media")
    .delete()
    .in(
      "id",
      rows.map((row) => row.id),
    );
  if (error) throw error;
}
