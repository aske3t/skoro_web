import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { ContentPage, ctaClass } from "@/components/layout/ContentPage";
import { findService, isServicePublished, services } from "@/lib/services";

// Страница каждой услуги из футера (P-41). Без описания — 404: плейсхолдеры в прод не выпускаем (CURRENT §8).
export const dynamicParams = false;

export function generateStaticParams() {
  return services.map(s => ({ slug: s.slug }));
}

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const service = findService((await params).slug);
  if (!service || !isServicePublished(service)) return {};
  return { title: `${service.title} — Skoro` };
}

export default async function ServicePage({ params }: Props) {
  const service = findService((await params).slug);
  if (!service || !isServicePublished(service)) notFound();

  return (
    <ContentPage
      backHref="/"
      backLabel="На главную"
      title={service.title}
      lead={service.description}
    >
      <Link href="/#contact" className={ctaClass}>
        Оставить заявку
        <ArrowUpRight aria-hidden size={16} className="transition group-hover:rotate-45" />
      </Link>
    </ContentPage>
  );
}
