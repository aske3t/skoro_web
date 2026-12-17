import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "@/test-utils/fake-supabase";

vi.mock("../telegram/order-admin.ts", () => ({ sendToAdmins: vi.fn() }));
vi.mock("../telegram/lead-card.ts", () => ({ refreshQuestionCard: vi.fn() }));

import { refreshQuestionCard } from "../telegram/lead-card";
import { sendToAdmins } from "../telegram/order-admin";
import { announceNewClient, formatNewClient } from "./announce";

const report = { name: "Цветы <А>", contacts: 2, locations: 1, adminName: "Анна", leadId: "lead" };
const { db } = fakeSupabase([]);

beforeEach(() => {
  vi.mocked(sendToAdmins).mockReset();
  vi.mocked(refreshQuestionCard).mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("announceNewClient", () => {
  it("writes one line without personal contacts", () => {
    expect(formatNewClient(report)).toBe(
      "👤 Новый клиент: <b>Цветы &lt;А&gt;</b>, контактов 2, точек 1. Создал(а): <b>Анна</b>",
    );
  });

  it("rebuilds the lead card only when there is a lead", async () => {
    await announceNewClient(db, report);
    expect(refreshQuestionCard).toHaveBeenCalledWith(db, "lead");
    await announceNewClient(db, { ...report, leadId: null });
    expect(refreshQuestionCard).toHaveBeenCalledOnce();
    expect(sendToAdmins).toHaveBeenCalledTimes(2);
  });

  it("does not let one failed message stop the other", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(sendToAdmins).mockRejectedValue(new Error("chat not found"));
    await expect(announceNewClient(db, report)).resolves.toBeUndefined();
    expect(refreshQuestionCard).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledOnce();
  });
});
