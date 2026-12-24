// Загрузка видео заказа (P-62) по одноразовой подписанной ссылке Storage, которую выдал сервер
// (`startOrderVideoUpload`). XHR, а не fetch: у fetch нет прогресса отправки, а видео — до 50 МБ.

/** Типы видео, которые принимает бакет `order-media`: MP4 (Android), MOV (iPhone), WebM. */
export const VIDEO_ACCEPT = "video/mp4,video/quicktime,video/webm";
export const VIDEO_TYPES = VIDEO_ACCEPT.split(",");
export const VIDEO_MAX_MB = 50;

export type VideoUpload = { done: Promise<void>; abort: () => void };

export function uploadVideo(url: string, file: File, onProgress: (share: number) => void): VideoUpload {
  const xhr = new XMLHttpRequest();
  const done = new Promise<void>((resolve, reject) => {
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`upload failed: ${xhr.status}`)));
    xhr.onerror = () => reject(new Error("upload failed: network"));
    xhr.onabort = () => reject(new DOMException("upload aborted", "AbortError"));
  });

  xhr.open("PUT", url);
  // Тело — сам файл: Storage берёт тип из заголовка и сверяет его со списком бакета.
  xhr.setRequestHeader("content-type", file.type);
  xhr.setRequestHeader("x-upsert", "false");
  // Публичный ключ — как у клиента supabase-js; права даёт токен в ссылке.
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (key) xhr.setRequestHeader("apikey", key);
  xhr.send(file);

  return { done, abort: () => xhr.abort() };
}
