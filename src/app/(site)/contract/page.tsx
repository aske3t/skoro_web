import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { ContentPage, ctaClass } from "@/components/layout/ContentPage";
import { CONTRACT_LEAD } from "@/lib/trust-pages";

// Страница из блока доверия в футере (P-41). Текст — `lib/trust-pages.ts`; пока пусто, 404 (CURRENT §8).
export const metadata: Metadata = { title: "Работаем по договору — Skoro" };

export default function ContractPage() {
  if (!CONTRACT_LEAD) notFound();
  return (
    <ContentPage
      backHref="/"
      backLabel="На главную"
      title="Работаем по договору"
      lead={CONTRACT_LEAD}
    >
      <Link href="/#contact" className={ctaClass}>
        Обсудить договор
        <ArrowUpRight aria-hidden size={16} className="transition group-hover:rotate-45" />
      </Link>
    </ContentPage>
  );
}
