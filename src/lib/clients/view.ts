// Что админка показывает о клиенте. Без серверного кода: типы и поиск нужны страницам.

import type { ServiceFormKind } from "./constants.ts";

export type ClientListItem = {
  id: string;
  name: string;
  type: string;
  ico: string | null;
  status: string;
  contacts: number;
};

export type ContactView = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  status: string;
  /** Только факт: сам Telegram id и хэш приглашения в браузер не отдаются. */
  telegramLinked: boolean;
  /** До какого времени действует выданное приглашение; `null` — нет, истекло или Telegram подключён. */
  inviteExpiresAt: string | null;
};

export type LocationView = {
  id: string;
  name: string;
  address: string;
  contactName: string | null;
  contactPhone: string | null;
  note: string | null;
  active: boolean;
  /** Забор («Откуда») и/или пункт приёма («Куда», своз; P-56). */
  isPickup: boolean;
  isDropoff: boolean;
  /** Последняя правка: по ней сервер узнаёт, что строку уже изменил другой админ (ADR-0007 §3). */
  updatedAt: string;
};

/** Страница правки точки. `refs` — что уберёт снятый флажок типа (`locationRefs`). */
export type LocationEditView = {
  clientName: string;
  location: LocationView;
  refs: { pickup: { name: string; price: boolean; byDefault: boolean }[]; delivery: string[] };
};

export type TariffLine = {
  label: string;
  price: number;
  /** Своей цены у клиента нет, действует базовая цена слота. */
  base: boolean;
};

export type TariffView =
  | {
      valid: true;
      /** Договорная цена (P-62): строк цен нет, цену заказа назначает менеджер. */
      negotiated?: true;
      lines: TariffLine[];
      byLocation: { location: string; lines: TariffLine[] }[];
      /** Комиссия и лимит выкупа (ADR-0008 §4); `null` — выкупа нет. */
      buyout: { fee: number; limit: number } | null;
    }
  | { valid: false };

export type OptionView = {
  id: string;
  name: string;
  active: boolean;
  tariff: TariffView;
  /** Точка или адрес забора по умолчанию. */
  pickup: string | null;
  /** Пункт приёма «Куда» по умолчанию — у услуги «Забор». */
  delivery: string | null;
  /** Названия точек по ролям в этой услуге (P-59); `null` — действует тип самих точек. */
  points: { pickup: string[]; delivery: string[] } | null;
  /** Последняя правка — для «Отключить / Включить» (ADR-0007 §3). */
  updatedAt: string;
};

export type ClientCardData = {
  id: string;
  name: string;
  type: string;
  ico: string | null;
  email: string | null;
  phone: string | null;
  paymentMethod: string;
  status: string;
  contacts: ContactView[];
  locations: LocationView[];
  options: OptionView[];
};

/** Включённая точка клиента для формы услуги: своя цена и «по умолчанию» (ADR-0008 §8). */
export type ServiceLocationView = { id: string; name: string; isPickup: boolean; isDropoff: boolean };

/** Точка в правке услуги: и отключённые — их роли и цены сохраняются до включения. */
export type EditLocationView = ServiceLocationView & { active: boolean };

/** Поля тарифа как в форме: цены строками («220,50»), пустая строка — «не задано». */
export type OptionFormView = {
  tariffKind: "slot_table" | "flat";
  price: string;
  prices: Record<string, string>;
  locationPrices: Record<string, Record<string, string>>;
  pickupLocationId: string;
  buyoutFee: string;
  buyoutLimit: string;
  deliveryLocationId: string;
};

/**
 * Правка услуги. `hasRoles` — у услуги свои роли точек (P-59, «➕ Услуга»); без них «Откуда» и
 * «Куда» берутся из типа точек. `tariffValid: false` — тариф заполнен с ошибкой, форма — как прочиталась.
 */
export type ServiceEditView = {
  clientName: string;
  service: {
    id: string;
    name: string;
    /** `task` — «Задача» (P-62): правится только название. */
    formKind: string;
    active: boolean;
    updatedAt: string;
    hasRoles: boolean;
    tariffValid: boolean;
  };
  form: {
    formKind: ServiceFormKind;
    name: string;
    points: { pickup: string[]; delivery: string[] };
    option: OptionFormView;
  };
  locations: EditLocationView[];
  slots: SlotView[];
};

/** Слот каталога: поле цены в тарифе. */
export type SlotView = { slug: string; label: string; basePrice: number };

/** Заявка, из которой создают клиента: что подставить в форму и показать подсказкой. */
export type LeadDraft = {
  id: string;
  number: number | null;
  name: string;
  email: string;
  phone: string | null;
  message: string | null;
};

/** Вопрос с сайта в списке заявок. */
export type LeadView = {
  id: string;
  number: number | null;
  createdAt: string;
  status: string;
  name: string | null;
  phone: string | null;
  email: string;
  message: string | null;
  client: { id: string; name: string } | null;
  handledBy: string | null;
  handledAt: string | null;
  /** Заметка «в решении» и причина отказа: только в админке, в группу не пишутся. */
  note: string | null;
  declineReason: string | null;
};

/** Регистр и диакритика не важны: «pekarna» находит «Pekárna». */
const searchable = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Поиск по названию и IČO. Идёт в браузере по уже загруженному списку: клиентов десятки,
 * а запрос с именем клиента не попадает ни в адрес, ни в логи.
 */
export function filterClients(clients: readonly ClientListItem[], query: string): ClientListItem[] {
  const text = searchable(query.trim());
  if (!text) return [...clients];
  const digits = /^[\d\s]+$/.test(text) ? text.replace(/\s/g, "") : null;
  return clients.filter(
    (client) => searchable(client.name).includes(text) || (digits !== null && client.ico?.includes(digits) === true),
  );
}
