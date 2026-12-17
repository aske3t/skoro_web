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
  };
};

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
});

export function initialState(lead: LeadDraft | null): NewClientState {
  return {
    // `id` выдаёт форма: по нему сервер узнаёт повторную отправку и не создаёт второго клиента.
    id: crypto.randomUUID(),
    leadId: lead?.id ?? null,
    client: { type: "company", name: "", ico: "", email: "", phone: "", defaultPaymentMethod: "invoice" },
    contacts: [newContact(lead)],
    locations: [],
    option: { tariffKind: "slot_table", price: "", prices: {}, locationPrices: {}, pickupLocationId: "" },
  };
}

/** Вместе с точкой уходят её цены и выбор «забирать отсюда»: иначе тариф ссылался бы на пустоту. */
export function withoutLocation(state: NewClientState, id: string): NewClientState {
  return {
    ...state,
    locations: state.locations.filter((location) => location.id !== id),
    option: {
      ...state.option,
      locationPrices: Object.fromEntries(Object.entries(state.option.locationPrices).filter(([key]) => key !== id)),
      pickupLocationId: state.option.pickupLocationId === id ? "" : state.option.pickupLocationId,
    },
  };
}
