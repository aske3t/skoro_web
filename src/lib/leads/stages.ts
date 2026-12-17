// Статусы вопросов с сайта (`leads.kind = 'question'`, P-55). Без серверного кода: нужны и страницам.
// У заявок на доставку свои статусы, их ведут кнопки «Взял в работу» и «Спам».

export const QUESTION_STATUSES = ["new", "deciding", "declined", "signed"] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

/**
 * Статусы, которые админ ставит сам. `signed` ставит только создание клиента из заявки
 * (`admin_create_client`): подписанных без клиента не бывает.
 */
export const MANUAL_STAGES = ["deciding", "declined"] as const;
export type ManualStage = (typeof MANUAL_STAGES)[number];

/** Из каких статусов можно перейти. Передумать можно в обе стороны, пока клиента нет. */
export const STAGE_FROM: Record<ManualStage, readonly QuestionStatus[]> = {
  deciding: ["new", "declined"],
  declined: ["new", "deciding"],
};

export const STAGE_LABEL: Record<QuestionStatus, string> = {
  new: "🆕 Новая",
  deciding: "🤔 В решении",
  declined: "❌ Отказался",
  signed: "✍️ Подписан",
};

export function isManualStage(value: unknown): value is ManualStage {
  return MANUAL_STAGES.includes(value as ManualStage);
}

export function nextStages(status: string): ManualStage[] {
  return MANUAL_STAGES.filter((stage) => STAGE_FROM[stage].some((from) => from === status));
}
