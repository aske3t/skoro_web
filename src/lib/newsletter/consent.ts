// TODO(владелец): текст согласия на рассылку и ссылка на политику конфиденциальности.
// Юридические тексты пишет только владелец (CLAUDE.md). Пока их нет, форма подписки скрыта (P-40, CURRENT §8).
export const CONSENT_TEXT = "";
export const PRIVACY_HREF = "";

/** Подписку показываем только с текстом согласия и ссылкой на политику. */
export const NEWSLETTER_READY = Boolean(CONSENT_TEXT && PRIVACY_HREF);
