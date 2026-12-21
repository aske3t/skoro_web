import { describe, expect, it } from "vitest";
import { buildOrderStatusEmail, type OrderStatusEmailInput } from "./order-status";

const ORDER: OrderStatusEmailInput = {
  id: "3f2b8c1e-9a47-4d6b-8e5f-1a2b3c4d5e6f",
  number: 12,
  contactName: "Anna",
  fromAddress: "Masarykova 1, Brno",
  toAddress: "Česká 5 <b>, Brno",
  scheduledFor: null,
  total: 220,
  buyoutFee: null,
  buyout: null,
  paymentMethod: "invoice",
};

describe("buildOrderStatusEmail", () => {
  it.each([
    ["accepted", "Objednávka č. 12 byla přijata", "jsme přijali"],
    ["delivered", "Objednávka č. 12 byla doručena", "byla doručena"],
    ["cancelled", "Objednávka č. 12 byla zrušena", "byla zrušena"],
  ] as const)("writes the %s email", (event, subject, body) => {
    const email = buildOrderStatusEmail(ORDER, event);
    expect(email.subject).toBe(subject);
    expect(email.text).toContain(body);
    expect(email.html).toContain(`<title>${subject}</title>`);
  });

  it("summarizes the order in Czech", () => {
    const { text } = buildOrderStatusEmail(ORDER, "accepted");
    expect(text).toContain("Dobrý den, Anna,");
    expect(text).toContain("Vyzvednutí: Masarykova 1, Brno");
    expect(text).toContain("Doručení: Česká 5 <b>, Brno");
    expect(text).toContain("Čas doručení: co nejdříve");
    expect(text).toContain("Cena: 220 Kč");
    expect(text).toContain("Platba: Fakturou");
    expect(text).toContain("+420 795 402 571");
  });

  it("shows the buyout fee inside the price and the buyout amount apart from it", () => {
    const { text } = buildOrderStatusEmail(
      { ...ORDER, total: 270, buyoutFee: 50, buyout: { amount: 1200, orderRef: "A-17" } },
      "accepted",
    );
    expect(text).toContain("Cena: 270 Kč (z toho poplatek za výkup 50 Kč)");
    expect(text).toContain("Výkup k proplacení: 1200 Kč, objednávka č. A-17");

    const plain = buildOrderStatusEmail(ORDER, "accepted").text;
    expect(plain).not.toContain("výkup");
    expect(plain).not.toContain("Výkup");
  });

  it("shows a chosen time in Prague time", () => {
    const { text } = buildOrderStatusEmail({ ...ORDER, scheduledFor: "2026-07-15T10:05:00Z" }, "accepted");
    expect(text).toContain("Čas doručení: 15.07.2026, 12:05");
  });

  it("escapes data in HTML", () => {
    const { html } = buildOrderStatusEmail(ORDER, "accepted");
    expect(html).toContain("Česká 5 &lt;b&gt;, Brno");
    expect(html).not.toContain("Česká 5 <b>");
  });

  it("copes with missing data", () => {
    const { subject, text } = buildOrderStatusEmail(
      { ...ORDER, number: null, contactName: null, fromAddress: null, toAddress: null, paymentMethod: "cash" },
      "delivered",
    );
    expect(subject).toBe("Objednávka č. 3F2B8C1E byla doručena");
    expect(text).toContain("Dobrý den,\n");
    expect(text).toContain("Vyzvednutí: —");
    expect(text).toContain("Platba: Hotově");
  });

  it("embeds the logo by content id", () => {
    expect(buildOrderStatusEmail(ORDER, "accepted").html).toContain('src="cid:skoro-logo"');
  });
});
