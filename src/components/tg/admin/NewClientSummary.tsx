import type { NewClient } from "@/lib/clients/create";
import type { SlotView } from "@/lib/clients/view";
import { locationKindLabel, PAYMENT_LABEL, TYPE_LABEL } from "./labels";
import { cardClass, Hint, hintClass, Section } from "./ui";

type Row = [label: string, value: string | null | undefined];

/** Сводка перед созданием: данные такие, какими сервер их сохранит. */
export function NewClientSummary({ client: data, slots }: { client: NewClient; slots: SlotView[] }) {
  const { client, contacts, locations, option } = data;
  const pickup = locations.find((location) => location.id === option.formDefaults.pickupLocationId);

  return (
    <>
      <h1 className="text-xl font-semibold">Проверьте данные</h1>
      <Section title="Клиент">
        <Rows
          rows={[
            [client.type === "company" ? "Название" : "Имя", client.name],
            ["Тип", TYPE_LABEL[client.type]],
            ["IČO", client.ico],
            ["Телефон", client.phone],
            ["Email", client.email],
            ["Расчёт", PAYMENT_LABEL[client.defaultPaymentMethod]],
          ]}
        />
      </Section>
      <Section title="Контакты">
        <div className="space-y-2">
          {contacts.map((contact, i) => (
            <Rows
              key={i}
              rows={[
                ["Имя", contact.name],
                ["Телефон", contact.phone],
                ["Email", contact.email ?? "нет, письма не придут"],
              ]}
            />
          ))}
        </div>
      </Section>
      <Section title="Точки">
        {locations.length === 0 && <Hint>Точек нет: адреса клиент вводит в заказе сам.</Hint>}
        <div className="space-y-2">
          {locations.map((location) => (
            <Rows
              key={location.id}
              rows={[
                ["Название", location.name],
                ["Тип", locationKindLabel(location)],
                ["Адрес", location.address],
                ["Кто на месте", location.contactName],
                ["Телефон на месте", location.contactPhone],
                ["Заметка", location.note],
              ]}
            />
          ))}
        </div>
      </Section>
      <Section title="Тариф">
        <Rows rows={[...tariffRows(data, slots), ["Забирать по умолчанию", pickup?.name]]} />
      </Section>
    </>
  );
}

function tariffRows(data: NewClient, slots: SlotView[]): Row[] {
  const { extras } = data.option.tariffParams;
  const buyout: Row[] = extras
    ? [
        ["Комиссия за выкуп", `${extras.buyoutFee} Kč`],
        ["Лимит выкупа", `${extras.buyoutLimit} Kč`],
      ]
    : [];
  return [...priceRows(data, slots), ...buyout];
}

function priceRows({ option, locations }: NewClient, slots: SlotView[]): Row[] {
  const params = option.tariffParams;
  if ("price" in params) return [["Любое время", `${params.price} Kč`]];
  const price = (value: number | undefined) => (value === undefined ? null : `${value} Kč`);
  return [
    ...slots.map((slot): Row => [slot.label, price(params.default[slot.slug])]),
    ...locations
      .filter((location) => location.isPickup)
      .flatMap((location) =>
        slots.map((slot): Row => [`${location.name}: ${slot.label}`, price(params.byLocation?.[location.id]?.[slot.slug])]),
      ),
  ];
}

/** Незаполненные строки не показываются. */
function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className={`divide-y divide-[var(--tg-theme-section-separator-color,rgba(127,127,127,0.25))] px-4 ${cardClass}`}>
      {rows.map(([label, value], i) =>
        value ? (
          <div key={i} className="flex justify-between gap-4 py-3 text-[15px]">
            <dt className={hintClass}>{label}</dt>
            <dd className="min-w-0 whitespace-pre-line break-words text-right">{value}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}
