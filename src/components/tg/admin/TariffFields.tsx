import type { ClientFieldErrors } from "@/lib/clients/constants";
import type { SlotView } from "@/lib/clients/view";
import { FieldError, inputClass, Segmented, TextField } from "./fields";
import type { LocationForm, NewClientState } from "./new-client-state";
import { cardClass, Hint, textButton } from "./ui";

type Option = NewClientState["option"];

/**
 * Тариф и точка забора по умолчанию. Цены — как введены, разбирает их сервер (`parseOption`).
 * Свои цены и «по умолчанию» — только у точек забора: цена считается по месту забора (P-56).
 */
export function TariffFields({
  option,
  slots,
  locations,
  errors,
  onChange,
  deliveryDefault = false,
}: {
  option: Option;
  slots: SlotView[];
  locations: TariffLocation[];
  errors: ClientFieldErrors;
  /** `touched` — путь поля, ошибку которого пора убрать. */
  onChange: (change: Partial<Option>, touched: string) => void;
  /** Показать «Куда привозить по умолчанию» — для услуги «Забор» (ADR-0008 §8). */
  deliveryDefault?: boolean;
}) {
  // Номер в подписи — как в разделе «Точки», где видны и пункты приёма.
  const titled = locations.map((location, i) => ({ location, title: locationTitle(location, i) }));
  const pickups = titled.filter(({ location }) => location.isPickup);
  const dropoffs = titled.filter(({ location }) => location.isDropoff);

  return (
    <div className="space-y-4">
      <Segmented
        name="option.tariffKind"
        label="Цена зависит от времени доставки?"
        value={option.tariffKind}
        options={[
          { value: "slot_table", label: "Да, по слотам" },
          { value: "flat", label: "Нет, одна цена" },
        ]}
        onChange={(tariffKind) => onChange({ tariffKind }, "option")}
      />
      {errors["option.tariffKind"] && <FieldError>Тариф заполнен с ошибкой: проверьте цены.</FieldError>}

      {option.tariffKind === "flat" ? (
        <TextField
          name="option.price"
          label="Цена, Kč"
          kind="price"
          value={option.price}
          error={errors["option.price"]}
          onChange={(price) => onChange({ price }, "option.price")}
        />
      ) : (
        <>
          <button
            type="button"
            className={textButton}
            onClick={() =>
              onChange(
                { prices: Object.fromEntries(slots.map((slot) => [slot.slug, String(slot.basePrice)])) },
                "option.prices",
              )
            }
          >
            Подставить базовые цены
          </button>
          {slots.map((slot) => {
            const path = `option.prices.${slot.slug}`;
            return (
              <TextField
                key={slot.slug}
                name={path}
                label={`${slot.label}, Kč`}
                kind="price"
                hint={`Базовая цена — ${slot.basePrice} Kč`}
                value={option.prices[slot.slug] ?? ""}
                error={errors[path]}
                onChange={(price) => onChange({ prices: { ...option.prices, [slot.slug]: price } }, path)}
              />
            );
          })}
          {pickups.map(({ location, title }) => (
            <LocationPrices
              key={location.id}
              location={location}
              title={title}
              slots={slots}
              prices={option.locationPrices[location.id] ?? {}}
              errors={errors}
              onChange={(prices, touched) =>
                onChange({ locationPrices: { ...option.locationPrices, [location.id]: prices } }, touched)
              }
            />
          ))}
        </>
      )}

      {pickups.length > 0 && (
        <div>
          <label htmlFor="option.pickupLocationId" className="mb-1 block text-sm">
            Откуда забирать по умолчанию
          </label>
          <select
            id="option.pickupLocationId"
            name="option.pickupLocationId"
            value={option.pickupLocationId}
            onChange={(e) => onChange({ pickupLocationId: e.target.value }, "option.pickupLocationId")}
            className={inputClass}
          >
            <option value="">Клиент выбирает сам</option>
            {pickups.map(({ location, title }) => (
              <option key={location.id} value={location.id}>
                {title}
              </option>
            ))}
          </select>
          {errors["option.pickupLocationId"] && <FieldError>Выберите точку из списка.</FieldError>}
        </div>
      )}

      {deliveryDefault && dropoffs.length === 0 && (
        <Hint>
          «Куда привозить по умолчанию» выбирается из пунктов приёма, а их у клиента нет. Для «Забора» отметьте у
          точки «Привозим сюда»: правка точки в админке — позже, пока SQL из руководства.
        </Hint>
      )}

      {deliveryDefault && dropoffs.length > 0 && (
        <div>
          <label htmlFor="option.deliveryLocationId" className="mb-1 block text-sm">
            Куда привозить по умолчанию
          </label>
          <select
            id="option.deliveryLocationId"
            name="option.deliveryLocationId"
            value={option.deliveryLocationId}
            onChange={(e) => onChange({ deliveryLocationId: e.target.value }, "option.deliveryLocationId")}
            className={inputClass}
          >
            <option value="">Клиент выбирает сам</option>
            {dropoffs.map(({ location, title }) => (
              <option key={location.id} value={location.id}>
                {title}
              </option>
            ))}
          </select>
          {errors["option.deliveryLocationId"] && <FieldError>Выберите пункт приёма из списка.</FieldError>}
        </div>
      )}

      <fieldset className="space-y-4">
        <legend className="mb-1 text-sm">Выкуп: курьер платит в точке за клиента</legend>
        <Hint>Оба поля пустые — галочки «Выкуп» в заказе не будет.</Hint>
        <TextField
          name="option.buyoutFee"
          label="Комиссия за выкуп, Kč"
          kind="price"
          optional
          value={option.buyoutFee}
          error={errors["option.buyoutFee"]}
          onChange={(buyoutFee) => onChange({ buyoutFee }, "option.buyoutFee")}
        />
        <TextField
          name="option.buyoutLimit"
          label="Лимит выкупа, Kč"
          kind="price"
          optional
          hint="Больше этой суммы клиент в заказе не укажет"
          value={option.buyoutLimit}
          error={errors["option.buyoutLimit"]}
          onChange={(buyoutLimit) => onChange({ buyoutLimit }, "option.buyoutLimit")}
        />
      </fieldset>
    </div>
  );
}

/** Что тарифу нужно о точке: из формы нового клиента или из карточки. */
export type TariffLocation = Pick<LocationForm, "id" | "name" | "isPickup" | "isDropoff">;

const locationTitle = (location: TariffLocation, index: number) => location.name.trim() || `Точка ${index + 1}`;

function LocationPrices({
  location,
  title,
  slots,
  prices,
  errors,
  onChange,
}: {
  location: TariffLocation;
  title: string;
  slots: SlotView[];
  prices: Record<string, string>;
  errors: ClientFieldErrors;
  onChange: (prices: Record<string, string>, touched: string) => void;
}) {
  return (
    <details className={`px-4 py-3 ${cardClass}`}>
      <summary className="cursor-pointer text-[15px]">Свои цены для «{title}»</summary>
      <div className="mt-3 space-y-4 [&_input]:bg-[var(--tg-theme-bg-color,#ffffff)]">
        <Hint>Пустая цена — такая же, как выше.</Hint>
        {slots.map((slot) => {
          const path = `option.locationPrices.${location.id}.${slot.slug}`;
          return (
            <TextField
              key={slot.slug}
              name={path}
              label={`${slot.label}, Kč`}
              kind="price"
              value={prices[slot.slug] ?? ""}
              error={errors[path]}
              onChange={(price) => onChange({ ...prices, [slot.slug]: price }, path)}
            />
          );
        })}
      </div>
    </details>
  );
}
