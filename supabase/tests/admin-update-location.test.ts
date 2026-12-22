// admin_update_location: миграция location_edit (db-security.md §14, P-56, P-59, P-60).
import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { expectPgError, migratedDb, scalar, type Db } from "./db";
import { ADMIN_TG_ID, addService, clientPayload, createClient, location, servicePayload } from "./fixtures";

const EDITOR_TG_ID = 100_000_002;

let db: Db;

beforeAll(async () => {
  db = await migratedDb();
});

type Option = { tariff_params: Record<string, unknown>; form_defaults: Record<string, unknown>; updated_at: string; updated_by_tg_id: number };

/**
 * Клиент с двумя точками и тремя услугами:
 *  - plain: без ролей точек, ссылается на обе точки (цены и «по умолчанию»);
 *  - roles: те же ссылки, но со своими ролями (`form_defaults.points`) — функция её не трогает;
 *  - other: без ролей, ссылается только на вторую точку.
 */
async function setup() {
  const pickup = location({ name: "Склад", is_pickup: true, is_dropoff: false });
  const both = location({ name: "Депо", is_pickup: true, is_dropoff: true });
  const clientId = await createClient(db, clientPayload({ locations: [pickup, both] }));

  const refs = (extra: Record<string, unknown> = {}) => ({
    tariff_kind: "slot_table",
    tariff_params: { byLocation: { [pickup.id]: { price: 100 }, [both.id]: { price: 120 } }, base: 150 },
    form_defaults: { pickupLocationId: pickup.id, deliveryLocationId: both.id, ...extra },
  });

  const plain = await addService(db, servicePayload(clientId, { option: refs() }));
  const roles = await addService(
    db,
    servicePayload(clientId, {
      option: refs({ points: { [pickup.id]: ["from"], [both.id]: ["from", "to"] } }),
    }),
  );
  const other = await addService(
    db,
    servicePayload(clientId, {
      option: {
        tariff_kind: "slot_table",
        tariff_params: { byLocation: { [both.id]: { price: 120 } } },
        form_defaults: { pickupLocationId: both.id },
      },
    }),
  );
  return { clientId, pickup, both, options: { plain, roles, other } };
}

async function option(optionId: string): Promise<Option> {
  const { rows } = await db.query<Option>(
    "select tariff_params, form_defaults, updated_at::text, updated_by_tg_id from public.client_options where option_id = $1",
    [optionId],
  );
  return rows[0];
}

/** updated_at точки текстом: в JS Date теряются микросекунды, и сверка дала бы conflict. */
async function locationUpdatedAt(locationId: string): Promise<string> {
  return scalar<string>(db, "select updated_at::text from public.client_locations where id = $1", [locationId]);
}

function update(p: Record<string, unknown>) {
  return scalar<string>(db, "select public.admin_update_location($1::jsonb)::text", [JSON.stringify(p)]);
}

function payload(
  clientId: string,
  loc: { id: string; name: string; address: string },
  updatedAt: string | undefined,
  kind: { is_pickup: boolean; is_dropoff: boolean },
) {
  return {
    client_id: clientId,
    location_id: loc.id,
    updated_at: updatedAt,
    location: {
      name: `${loc.name} (изменено)`,
      address: loc.address,
      contact_name: "Контакт на точке",
      contact_phone: "+420700000003",
      note: "Звонить заранее",
      ...kind,
    },
    updated_by_tg_id: EDITOR_TG_ID,
  };
}

let ctx: Awaited<ReturnType<typeof setup>>;
let before: Record<keyof typeof ctx.options, Option>;

beforeEach(async () => {
  ctx = await setup();
  before = {
    plain: await option(ctx.options.plain),
    roles: await option(ctx.options.roles),
    other: await option(ctx.options.other),
  };
});

describe("защита от чужой правки", () => {
  test.each([
    ["другое updated_at", "2000-01-01 00:00:00+00"],
    ["пустое updated_at", undefined],
  ])("%s → conflict, ничего не меняется", async (_, updatedAt) => {
    const loadedAt = await locationUpdatedAt(ctx.pickup.id);
    await expectPgError(update(payload(ctx.clientId, ctx.pickup, updatedAt, { is_pickup: false, is_dropoff: true })), {
      message: "conflict",
    });
    expect(await locationUpdatedAt(ctx.pickup.id)).toBe(loadedAt);
    expect(await option(ctx.options.plain)).toEqual(before.plain);
  });

  test("точка другого клиента → location_not_found", async () => {
    const stranger = await createClient(db, clientPayload());
    const updatedAt = await locationUpdatedAt(ctx.pickup.id);
    await expectPgError(update(payload(stranger, ctx.pickup, updatedAt, { is_pickup: true, is_dropoff: false })), {
      message: "location_not_found",
    });
    const name = await scalar<string>(db, "select name from public.client_locations where id = $1", [ctx.pickup.id]);
    expect(name).toBe("Склад");
  });
});

describe("правка точки", () => {
  test("пишет поля точки, возвращает новое updated_at; тип не снят — тариф не трогается", async () => {
    const updatedAt = await locationUpdatedAt(ctx.pickup.id);
    const result = await update(payload(ctx.clientId, ctx.pickup, updatedAt, { is_pickup: true, is_dropoff: true }));

    const { rows } = await db.query(
      `select name, contact_name, contact_phone, note, is_pickup, is_dropoff, updated_at::text, updated_by_tg_id
       from public.client_locations where id = $1`,
      [ctx.pickup.id],
    );
    expect(rows).toEqual([
      {
        name: "Склад (изменено)",
        contact_name: "Контакт на точке",
        contact_phone: "+420700000003",
        note: "Звонить заранее",
        is_pickup: true,
        is_dropoff: true,
        updated_at: result,
        updated_by_tg_id: EDITOR_TG_ID,
      },
    ]);
    expect(result).not.toBe(updatedAt);

    for (const key of ["plain", "roles", "other"] as const) {
      expect(await option(ctx.options[key]), key).toEqual(before[key]);
    }
  });

  test("без типа отклоняется client_locations_kind_check, тариф не трогается", async () => {
    const updatedAt = await locationUpdatedAt(ctx.pickup.id);
    await expectPgError(update(payload(ctx.clientId, ctx.pickup, updatedAt, { is_pickup: false, is_dropoff: false })), {
      code: "23514",
      constraint: "client_locations_kind_check",
    });
    expect(await locationUpdatedAt(ctx.pickup.id)).toBe(updatedAt);
    expect(await option(ctx.options.plain)).toEqual(before.plain);
  });
});

describe("снят тип — чистка тарифа у услуг без form_defaults.points", () => {
  test("снят is_pickup: уходят byLocation.<id> и pickupLocationId", async () => {
    const { clientId, pickup, both } = ctx;
    const updatedAt = await locationUpdatedAt(pickup.id);
    const result = await update(payload(clientId, pickup, updatedAt, { is_pickup: false, is_dropoff: true }));

    const plain = await option(ctx.options.plain);
    expect(plain.tariff_params).toEqual({ byLocation: { [both.id]: { price: 120 } }, base: 150 });
    expect(plain.form_defaults).toEqual({ deliveryLocationId: both.id });
    expect(plain.updated_at).toBe(result);
    expect(plain.updated_by_tg_id).toBe(EDITOR_TG_ID);

    // Своя роль точек — ничего не меняется, в том числе updated_at и автор.
    expect(await option(ctx.options.roles)).toEqual(before.roles);
    // Без ссылок на точку — тоже.
    expect(await option(ctx.options.other)).toEqual(before.other);
    expect(before.other.updated_by_tg_id).toBe(ADMIN_TG_ID);
  });

  test("снят is_dropoff: уходит только deliveryLocationId", async () => {
    const { clientId, pickup, both } = ctx;
    const updatedAt = await locationUpdatedAt(both.id);
    const result = await update(payload(clientId, both, updatedAt, { is_pickup: true, is_dropoff: false }));

    const plain = await option(ctx.options.plain);
    expect(plain.tariff_params).toEqual(before.plain.tariff_params);
    expect(plain.form_defaults).toEqual({ pickupLocationId: pickup.id });
    expect(plain.updated_at).toBe(result);
    expect(plain.updated_by_tg_id).toBe(EDITOR_TG_ID);

    expect(await option(ctx.options.roles)).toEqual(before.roles);
    expect(await option(ctx.options.other)).toEqual(before.other);
  });

  test("снят is_pickup у точки, на которую ссылается только other", async () => {
    const { clientId, both } = ctx;
    const updatedAt = await locationUpdatedAt(both.id);
    const result = await update(payload(clientId, both, updatedAt, { is_pickup: false, is_dropoff: true }));

    const other = await option(ctx.options.other);
    expect(other.tariff_params).toEqual({ byLocation: {} });
    expect(other.form_defaults).toEqual({});
    expect(other.updated_at).toBe(result);

    const plain = await option(ctx.options.plain);
    expect(plain.tariff_params).toEqual({ byLocation: { [ctx.pickup.id]: { price: 100 } }, base: 150 });
    expect(plain.form_defaults).toEqual(before.plain.form_defaults);

    expect(await option(ctx.options.roles)).toEqual(before.roles);
  });

  test("услуги другого клиента не трогаются", async () => {
    const strangerLocation = location();
    const stranger = await createClient(db, clientPayload({ locations: [strangerLocation] }));
    // Чужая услуга ссылается на точку нашего клиента (например, данными из SQL).
    const strangerService = await addService(
      db,
      servicePayload(stranger, {
        option: {
          tariff_kind: "slot_table",
          tariff_params: { byLocation: { [ctx.pickup.id]: { price: 1 } } },
          form_defaults: { pickupLocationId: ctx.pickup.id },
        },
      }),
    );
    const strangerBefore = await option(strangerService);

    const updatedAt = await locationUpdatedAt(ctx.pickup.id);
    await update(payload(ctx.clientId, ctx.pickup, updatedAt, { is_pickup: false, is_dropoff: true }));

    expect(await option(strangerService)).toEqual(strangerBefore);
  });
});
