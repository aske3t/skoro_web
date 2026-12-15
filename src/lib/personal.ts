// Версия сайта для частных клиентов: /personal и подстраницы, ссылки на них в футере (P-42).
// TODO(владелец): тексты страниц. Пока страница — шаблон, она отвечает 404, а в футере её нет
// (релиз пилота, шаг 6: плейсхолдеры в прод не выпускаем, CURRENT §8).
export type PersonalPage = {
  slug: string;
  title: string;
  description: string;
};

export const personalPages: PersonalPage[] = [
  { slug: "price", title: "Цена доставки", description: "" },
  { slug: "how-to-order", title: "Как заказать", description: "" },
  { slug: "faq", title: "Частые вопросы", description: "" },
];

// TODO(владелец): вопросы и ответы для /personal/faq. Пустые пары показываются плейсхолдерами.
export const faq: { question: string; answer: string }[] = [
  { question: "", answer: "" },
  { question: "", answer: "" },
  { question: "", answer: "" },
];

// TODO(владелец): вводный текст раздела /personal. Пока пусто, раздел отвечает 404.
export const PERSONAL_LEAD = "";

export function personalHref(slug: string): string {
  return `/personal/${slug}`;
}

export function findPersonalPage(slug: string): PersonalPage | undefined {
  return personalPages.find(p => p.slug === slug);
}

/** Страница ещё шаблон: её не показываем. */
export function isPersonalDraft(page: PersonalPage): boolean {
  if (!page.description) return true;
  return page.slug === "faq" && faq.some(item => !item.question || !item.answer);
}

/** Раздел открыт, когда есть вводный текст и хотя бы одна готовая подстраница. */
export function isPersonalSectionPublished(): boolean {
  return Boolean(PERSONAL_LEAD) && personalPages.some(p => !isPersonalDraft(p));
}
