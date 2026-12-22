// admin_add_client_service и триггер client_options_check_owner: миграции client_services
// и client_options (db-security.md §7, §13).
import { beforeAll, describe, expect, test } from "vitest";
import { asRole, count, expectPgError, migratedDb, type Db } from "./db";
import { ADMIN_TG_ID, addService, clientPayload, createClient, servicePayload, uuid } from "./fixtures";

let db: Db;

beforeAll(async () => {
  db = await migratedDb();
});

describe("услуга", () => {
  test("пишет service_options с client_id и client_options с тарифом", async () => {
    const clientId = await createClient(db, clientPayload());
    const p = servicePayload(clientId, {
      option: {
        tariff_kind: "flat",
        tariff_params: { price: 90, extras: { buyoutFee: 20, buyoutLimit: 2000 } },
        form_defaults: { deliveryLocationId: uuid() },
      },
    });
    const serviceId = await addService(db, p);
    expect(serviceId).toBe(p.service.id);

    const service = await db.query("select slug, name, form_kind, client_id, active from public.service_options where id = $1", [
      serviceId,
    ]);
    expect(service.rows).toEqual([
      {
        slug: `c_${serviceId.replaceAll("-", "")}`,
        name: "Забор",
        form_kind: "city_delivery",
        client_id: clientId,
        active: true,
      },
    ]);

    const option = await db.query(
      "select client_id, tariff_kind, tariff_params, form_defaults, updated_by_tg_id from public.client_options where option_id = $1",
      [serviceId],
    );
    expect(option.rows).toEqual([
      {
        client_id: clientId,
        tariff_kind: "flat",
        tariff_params: p.option.tariff_params,
        form_defaults: p.option.form_defaults,
        updated_by_tg_id: ADMIN_TG_ID,
      },
    ]);
  });

  test("display_order — максимум у клиента + 1", async () => {
    const clientId = await createClient(db, clientPayload());
    await db.query("update public.client_options set display_order = 7 where client_id = $1", [clientId]);

    const first = await addService(db, servicePayload(clientId));
    const second = await addService(db, servicePayload(clientId));

    const rows = await db.query<{ option_id: string; display_order: number }>(
      "select option_id, display_order from public.client_options where client_id = $1 and option_id = any($2::uuid[]) order by display_order",
      [clientId, [first, second]],
    );
    expect(rows.rows).toEqual([
      { option_id: first, display_order: 8 },
      { option_id: second, display_order: 9 },
    ]);
  });

  test("повтор с тем же service.id возвращает ту же услугу и не дублирует", async () => {
    const clientId = await createClient(db, clientPayload());
    const p = servicePayload(clientId);
    await addService(db, p);
    const services = await count(db, "select 1 from public.service_options where client_id = $1", [clientId]);
    const options = await count(db, "select 1 from public.client_options where client_id = $1", [clientId]);

    expect(await addService(db, { ...p, service: { ...p.service, name: "Другое название" } })).toBe(p.service.id);

    expect(await count(db, "select 1 from public.service_options where client_id = $1", [clientId])).toBe(services);
    expect(await count(db, "select 1 from public.client_options where client_id = $1", [clientId])).toBe(options);
    const name = await db.query("select name from public.service_options where id = $1", [p.service.id]);
    expect(name.rows).toEqual([{ name: "Забор" }]);
  });

  test("client_not_found — ничего не пишет", async () => {
    const p = servicePayload(uuid());
    await expectPgError(addService(db, p), { message: "client_not_found" });
    expect(await count(db, "select 1 from public.service_options where id = $1", [p.service.id])).toBe(0);
  });

  test("ошибка в тарифе — ни услуги, ни опции", async () => {
    const clientId = await createClient(db, clientPayload());
    const p = servicePayload(clientId, { option: { tariff_kind: "flat" } });
    await expectPgError(addService(db, p), { code: "23502" });
    expect(await count(db, "select 1 from public.service_options where id = $1", [p.service.id])).toBe(0);
  });
});

describe("client_options_check_owner", () => {
  test("чужую уникальную опцию не подключить ни вставкой, ни сменой клиента", async () => {
    const owner = await createClient(db, clientPayload());
    const other = await createClient(db, clientPayload());
    const serviceId = await addService(db, servicePayload(owner));

    await asRole(db, "service_role", async () => {
      await expectPgError(
        db.query(
          "insert into public.client_options (client_id, option_id, tariff_kind, tariff_params) values ($1, $2, 'flat', '{}')",
          [other, serviceId],
        ),
        { message: "option_belongs_to_other_client" },
      );
      await expectPgError(
        db.query("update public.client_options set client_id = $1 where option_id = $2", [other, serviceId]),
        { message: "option_belongs_to_other_client" },
      );
    });

    const rows = await db.query("select client_id from public.client_options where option_id = $1", [serviceId]);
    expect(rows.rows).toEqual([{ client_id: owner }]);
  });

  test("общую опцию каталога подключает любой клиент", async () => {
    const clientId = await createClient(db, clientPayload());
    const { rows } = await db.query<{ id: string }>("select id from public.service_options where slug = 'city_delivery'");
    await db.query("delete from public.client_options where client_id = $1", [clientId]);
    await asRole(db, "service_role", () =>
      db.query(
        "insert into public.client_options (client_id, option_id, tariff_kind, tariff_params) values ($1, $2, 'flat', '{}')",
        [clientId, rows[0].id],
      ),
    );
    expect(await count(db, "select 1 from public.client_options where client_id = $1", [clientId])).toBe(1);
  });
});
