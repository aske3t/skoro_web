import { describe, expect, it } from "vitest";
import { parseLeadStart } from "./start-param";
import { describeTariff } from "./tariff-view";
import { filterClients, type ClientListItem } from "./view";

const client = (name: string, ico: string | null): ClientListItem => ({
  id: name,
  name,
  type: "company",
  ico,
  status: "active",
  contacts: 1,
});
const CLIENTS = [client("Цветы Анна", "12345678"), client("Pekárna", "87654321"), client("Борис 24", null)];
const names = (query: string) => filterClients(CLIENTS, query).map((c) => c.name);

describe("filterClients", () => {
  it.each([
    ["", ["Цветы Анна", "Pekárna", "Борис 24"]],
    ["  ", ["Цветы Анна", "Pekárna", "Борис 24"]],
    ["анна", ["Цветы Анна"]],
    ["PEK", ["Pekárna"]],
    ["pekarna", ["Pekárna"]],
    ["1234", ["Цветы Анна"]],
    ["876 54 321", ["Pekárna"]],
    ["24", ["Борис 24"]],
    ["нет такого", []],
  ])("%j", (query, expected) => expect(names(query)).toEqual(expected));
});

describe("parseLeadStart", () => {
  const id = "22222222-2222-4222-8222-222222222222";
  it("takes only lead_<uuid>", () => {
    expect(parseLeadStart(`lead_${id}`)).toBe(id);
    for (const other of [null, "", id, "lead_", "lead_1", `lead_${id}x`, `order_${id}`]) {
      expect(parseLeadStart(other)).toBeNull();
    }
  });
});

describe("describeTariff", () => {
  const slots = [{ slug: "day", label: "День", base_price: 150 }];

  it("shows a negotiated price without lines (P-62)", () => {
    expect(describeTariff("quote", {}, slots, [])).toEqual({ valid: true, negotiated: true, lines: [], byLocation: [], buyout: null });
    expect(describeTariff("quote", { price: 1 }, slots, [])).toEqual({ valid: false });
  });

  it("shows one line for a flat price", () => {
    expect(describeTariff("flat", { price: 99 }, slots, [])).toEqual({
      valid: true,
      lines: [{ label: "Любое время", price: 99, base: false }],
      byLocation: [],
      buyout: null,
    });
  });

  it("shows the buyout fee and limit of any tariff kind", () => {
    const extras = { buyoutFee: 50, buyoutLimit: 3000 };
    expect(describeTariff("flat", { price: 99, extras }, slots, [])).toMatchObject({ buyout: { fee: 50, limit: 3000 } });
    expect(describeTariff("slot_table", { default: { day: 1 }, extras }, slots, [])).toMatchObject({
      valid: true,
      lines: [{ label: "День", price: 1, base: false }],
      buyout: { fee: 50, limit: 3000 },
    });
  });

  it.each([
    ["an unknown kind", "weight", { price: 1 }],
    ["missing params", "slot_table", null],
    ["an unknown location", "slot_table", { default: { day: 1 }, byLocation: { other: { day: 2 } } }],
  ])("does not show prices for %s", (_, kind, params) => {
    expect(describeTariff(kind, params, slots, [])).toEqual({ valid: false });
  });
});
