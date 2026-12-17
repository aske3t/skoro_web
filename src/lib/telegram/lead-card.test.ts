import { Bot } from "grammy";
import type { Update, UserFromGetMe } from "grammy/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fail, fakeSupabase, ok, type QueryResult } from "@/test-utils/fake-supabase";
import type { QuestionLead } from "../leads/question-leads";

vi.mock("server-only", () => ({}));
vi.mock("../supabase/admin.ts", () => ({ createAdminClient: vi.fn() }));
vi.mock("./bot-api.ts", () => ({ botApi: vi.fn() }));

import { createAdminClient } from "../supabase/admin";
import { botApi } from "./bot-api";
import { buildLeadCallback } from "./callback-data";
import { registerLeadCallbacks } from "./lead-callbacks";
import { buildQuestionCard, refreshQuestionCard } from "./lead-card";

const LEAD = "22222222-2222-4222-8222-222222222222";
const CLIENT = "11111111-1111-4111-8111-111111111111";
const ADMIN = 100;
const COURIER = 200;

const lead = (over: Partial<QuestionLead> = {}): QuestionLead => ({
  id: LEAD,
  number: 7,
  created_at: "2026-12-17T09:00:00Z",
  kind: "question",
  first_name: "Пётр",
  last_name: null,
  email: "p@example.com",
  phone: "+420777000111",
  message: "Хотим работать с вами",
  utm: null,
  pickup_address: null,
  delivery_address: null,
  delivery_at: null,
  recipient_name: null,
  recipient_phone: null,
  payment_method: null,
  customer_type: null,
  ico: null,
  company_name: null,
  ico_verified: null,
  status: "new",
  handled_by_name: null,
  handled_at: null,
  client_id: null,
  tg_chat_id: -100,
  tg_message_id: 5,
  clients: null,
  ...over,
});
const handled = { handled_by_name: "Анна", handled_at: "2026-12-17T10:00:00Z" };
const signed = lead({ ...handled, status: "signed", client_id: CLIENT, clients: { name: "Цветы <А>" } });

beforeEach(() => {
  vi.stubEnv("TELEGRAM_ADMIN_IDS", String(ADMIN));
  vi.stubEnv("TELEGRAM_COURIER_IDS", String(COURIER));
  vi.stubEnv("TELEGRAM_BOT_USERNAME", "skoro_bot");
  vi.stubEnv("TELEGRAM_ADMIN_APP_NAME", "clients");
  vi.mocked(createAdminClient).mockReset();
  vi.mocked(botApi).mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("buildQuestionCard", () => {
  it("shows the stage and leaves the way to a client", () => {
    const card = buildQuestionCard(lead({ ...handled, status: "deciding" }));
    expect(card.text).toContain("🤔 В решении · <b>Анна</b> · 17.12.2026, 11:00");
    expect(card.options.reply_markup.inline_keyboard.flat().map((b) => b.text)).toEqual(["❌ Отказался", "👤 Сделать клиентом"]);
  });

  it("shows the client and no buttons after signing", () => {
    const card = buildQuestionCard(signed);
    expect(card.text).toContain("👤 Клиент: <b>Цветы &lt;А&gt;</b>\n✍️ Подписан · <b>Анна</b>");
    expect(card.options.reply_markup.inline_keyboard).toEqual([]);
  });
});

describe("refreshQuestionCard", () => {
  const editMessageText = vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true);
  beforeEach(() => {
    editMessageText.mockClear();
    vi.mocked(botApi).mockReturnValue({ editMessageText } as never);
  });

  it("edits the card where it was sent, as the service bot", async () => {
    await refreshQuestionCard(fakeSupabase([ok(signed)]).db, LEAD);
    expect(botApi).toHaveBeenCalledWith("service");
    expect(editMessageText.mock.calls[0].slice(0, 2)).toEqual([-100, 5]);
  });

  it.each([
    ["a lead sent before positions were saved", lead({ tg_chat_id: null, tg_message_id: null })],
    ["a missing lead", null],
  ])("does nothing for %s", async (_, row) => {
    await refreshQuestionCard(fakeSupabase([ok(row)]).db, LEAD);
    expect(editMessageText).not.toHaveBeenCalled();
  });
});

describe("stage buttons in the group", () => {
  async function press(from: number, results: QueryResult[], action: "deciding" | "declined" = "declined") {
    const { db, queries } = fakeSupabase(results);
    vi.mocked(createAdminClient).mockReturnValue(db);
    const bot = new Bot("1:test", {
      botInfo: { id: 1, is_bot: true, first_name: "Skoro", username: "skoro_bot" } as UserFromGetMe,
    });
    const sent: { method: string; payload: Record<string, unknown> }[] = [];
    bot.api.config.use(async (_prev, method, payload) => {
      sent.push({ method, payload: payload as Record<string, unknown> });
      return { ok: true, result: true as never };
    });
    registerLeadCallbacks(bot);
    await bot.handleUpdate({
      update_id: 1,
      callback_query: {
        id: "1",
        from: { id: from, is_bot: false, first_name: "Анна" },
        chat_instance: "1",
        data: buildLeadCallback(action, LEAD),
        message: { message_id: 5, date: 0, chat: { id: -100, type: "supergroup", title: "Заявки" } },
      },
    } as Update);
    const of = (method: string) => sent.find((s) => s.method === method)?.payload;
    return { answer: of("answerCallbackQuery"), edit: of("editMessageText"), queries };
  }

  it("lets an admin change the stage and rebuilds the card", async () => {
    const { answer, edit } = await press(ADMIN, [ok(lead({ ...handled, status: "declined" }))]);
    expect(answer).toMatchObject({ text: "❌ Отказался", show_alert: false });
    expect(edit?.text).toContain("❌ Отказался · <b>Анна</b>");
  });

  it.each([COURIER, 999])("refuses %s before touching the database", async (from) => {
    const { answer, edit } = await press(from, []);
    expect(answer).toMatchObject({ text: "Это действие доступно только администраторам.", show_alert: true });
    expect(edit).toBeUndefined();
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("shows the current state when the lead is already signed", async () => {
    const { answer, edit } = await press(ADMIN, [ok(null), ok(signed)]);
    expect(answer).toMatchObject({ text: "Статус заявки уже другой: ✍️ Подписан.", show_alert: true });
    expect(edit?.text).toContain("👤 Клиент:");
  });

  it("answers when the database fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { answer, edit } = await press(ADMIN, [fail("42501")]);
    expect(answer).toMatchObject({ show_alert: true });
    expect(edit).toBeUndefined();
  });
});
