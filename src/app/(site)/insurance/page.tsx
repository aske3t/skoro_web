import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { ContentPage, ctaClass } from "@/components/layout/ContentPage";
import { INSURANCE_LEAD } from "@/lib/trust-pages";

// Страница из блока доверия в футере (P-41). Текст — `lib/trust-pages.ts`; пока пусто, 404 (CURRENT §8).
export const metadata: Metadata = { title: "Страховка отправления — Skoro" };

export default function InsurancePage() {
  if (!INSURANCE_LEAD) notFound();
  return (
    <ContentPage
      backHref="/"
      backLabel="На главную"
      title="Страховка отправления"
      lead={INSURANCE_LEAD}
    >
      <Link href="/#contact" className={ctaClass}>
        Оставить заявку
        <ArrowUpRight aria-hidden size={16} className="transition group-hover:rotate-45" />
      </Link>
    </ContentPage>
  );
}
