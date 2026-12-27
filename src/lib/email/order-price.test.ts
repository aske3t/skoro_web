import { describe, expect, it } from "vitest";
import { buildOrderPriceEmail } from "./order-price";
import type { OrderStatusEmailInput } from "./order-status";

const ORDER: OrderStatusEmailInput = {
  id: "3f2b8c1e-9a47-4d6b-8e5f-1a2b3c4d5e6f",
  number: 31,
  contactName: "Anna",
  fromAddress: null,
  toAddress: "Sklad <1>, Brno",
  scheduledFor: null,
  total: null,
  buyoutFee: null,
  buyout: null,
  paymentMethod: "cash",
};

describe("buildOrderPriceEmail", () => {
  it("offers the price and sends the client to Telegram to confirm", () => {
    const email = buildOrderPriceEmail(ORDER, { price: 450, note: "Včetně čekání" }, "offer");
    expect(email.subject).toBe("Cena objednávky č. 31");
    expect(email.text).toContain("jsme stanovili na 450 Kč");
    expect(email.text).toContain("v Telegramu");
    expect(email.text).toContain("Cena: 450 Kč");
    expect(email.text).toContain("Poznámka: Včetně čekání");
    expect(email.text).toContain("Platba: Hotově");
  });

  it("confirms the agreed price, with decimals and without a note", () => {
    const email = buildOrderPriceEmail(ORDER, { price: 220.5, note: null }, "agreed");
    expect(email.subject).toBe("Cena objednávky č. 31 je potvrzena");
    expect(email.text).toContain("je potvrzena: 220,50 Kč");
    expect(email.text).not.toContain("Poznámka");
  });

  it("escapes data in HTML", () => {
    const { html } = buildOrderPriceEmail(ORDER, { price: 450, note: "<script>" }, "offer");
    expect(html).toContain("Sklad &lt;1&gt;, Brno");
    expect(html).not.toContain("<script>");
  });
});
