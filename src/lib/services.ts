// Страницы услуг (/services/[slug]) и ссылки на них в футере.
// TODO(владелец): описание каждой услуги. Пока поле пустое, страница отвечает 404, а в футере её нет
// (релиз пилота, шаг 6: плейсхолдеры в прод не выпускаем, CURRENT §8).
export type Service = {
  slug: string;
  title: string;
  description: string;
};

export const services: Service[] = [
  { slug: "documents", title: "Доставка документов", description: "" },
  { slug: "power-of-attorney", title: "Курьер по доверенности", description: "" },
  { slug: "on-demand", title: "Курьер под задачу", description: "" },
  { slug: "express", title: "Экспресс-доставка", description: "" },
  { slug: "intercity", title: "Междугородние перевозки", description: "" },
  { slug: "moving", title: "Крупногабаритные перевозки и переезды", description: "" },
  { slug: "international", title: "Посылки за границу", description: "" },
];

export function serviceHref(slug: string): string {
  return `/services/${slug}`;
}

/** Услуга с описанием — у неё есть страница и ссылка в футере. */
export function isServicePublished(service: Service): boolean {
  return Boolean(service.description);
}

export function findService(slug: string): Service | undefined {
  return services.find(s => s.slug === slug);
}
