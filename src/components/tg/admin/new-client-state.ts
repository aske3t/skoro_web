import type { TariffKindName } from "@/lib/clients/constants";
import type { LeadDraft } from "@/lib/clients/view";
import { formatPhoneInput } from "@/lib/leads/phone-format";

export type ContactForm = { key: string; name: string; phone: string; email: string };

export type LocationForm = {
  id: string;
  name: string;
  address: string;
  contactName: string;
  contactPhone: string;
  note: string;
  /** Забираем отсюда («Откуда») и/или привозим сюда («Куда», своз; P-56). */
  isPickup: boolean;
  isDropoff: boolean;
};

/** Форма как введена. Разбирает и нормализует её сервер (`parseNewClient`). */
export type NewClientState = {
  id: string;
  leadId: string | null;
  client: {
    type: "company" | "person";
    name: string;
    ico: string;
    email: string;
    phone: string;
    defaultPaymentMethod: "invoice" | "cash";
  };
  contacts: ContactForm[];
  locations: LocationForm[];
  option: {
    tariffKind: TariffKindName;
    price: string;
    prices: Record<string, string>;
    locationPrices: Record<string, Record<string, string>>;
    pickupLocationId: string;
    /** Выкуп (ADR-0008 §4): комиссия и лимит, оба или ни одного. */
    buyoutFee: string;
    buyoutLimit: string;
    /** «Куда» по умолчанию — у услуги «Забор»; в форме нового клиента не показывается. */
    deliveryLocationId: string;
  };
};

export const emptyOption = (): NewClientState["option"] => ({
  tariffKind: "slot_table",
  price: "",
  prices: {},
  locationPrices: {},
  pickupLocationId: "",
  buyoutFee: "",
  buyoutLimit: "",
  deliveryLocationId: "",
});

/** Из заявки подставляется первый контакт: имя, телефон, email (ADR-0007). */
export const newContact = (lead?: LeadDraft | null): ContactForm => ({
  key: crypto.randomUUID(),
  name: lead?.name ?? "",
  phone: lead?.phone ? formatPhoneInput(lead.phone) : "",
  email: lead?.email ?? "",
});

export const newLocation = (): LocationForm => ({
  id: crypto.randomUUID(),
  name: "",
  address: "",
  contactName: "",
  contactPhone: "",
  note: "",
  isPickup: true,
  isDropoff: false,
});

export function initialState(lead: LeadDraft | null): NewClientState {
  return {
    // `id` выдаёт форма: по нему сервер узнаёт повторную отправку и не создаёт второго клиента.
    id: crypto.randomUUID(),
    leadId: lead?.id ?? null,
    client: { type: "company", name: "", ico: "", email: "", phone: "", defaultPaymentMethod: "invoice" },
    contacts: [newContact(lead)],
    locations: [],
    option: emptyOption(),
  };
}

/** Тариф без ссылок на точку: её своих цен и выбора «забирать отсюда». */
function withoutPickupRefs(option: NewClientState["option"], id: string): NewClientState["option"] {
  return {
    ...option,
    locationPrices: Object.fromEntries(Object.entries(option.locationPrices).filter(([key]) => key !== id)),
    pickupLocationId: option.pickupLocationId === id ? "" : option.pickupLocationId,
  };
}

/** Вместе с точкой уходят её цены и выбор «забирать отсюда»: иначе тариф ссылался бы на пустоту. */
export function withoutLocation(state: NewClientState, id: string): NewClientState {
  return {
    ...state,
    locations: state.locations.filter((location) => location.id !== id),
    option: withoutPickupRefs(state.option, id),
  };
}

/**
 * Смена типа точки. Перестала быть точкой забора — уходят её цены и «забирать по умолчанию»:
 * цена считается по точке забора, а пункт приёма в «Откуда» не выбрать.
 */
export function withLocationKind(
  state: NewClientState,
  id: string,
  kind: Partial<Pick<LocationForm, "isPickup" | "isDropoff">>,
): NewClientState {
  const locations = state.locations.map((location) => (location.id === id ? { ...location, ...kind } : location));
  const stillPickup = locations.find((location) => location.id === id)?.isPickup ?? false;
  return { ...state, locations, option: stillPickup ? state.option : withoutPickupRefs(state.option, id) };
}
