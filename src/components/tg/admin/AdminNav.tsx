import Link from "next/link";
import { cardClass, focusClass, hintClass } from "./ui";

const PAGES = [
  { key: "clients", href: "/tg/admin/clients", label: "Клиенты" },
  { key: "leads", href: "/tg/admin/leads", label: "Заявки" },
] as const;

export function AdminNav({ current }: { current?: (typeof PAGES)[number]["key"] }) {
  return (
    <nav aria-label="Разделы" className={`mb-4 flex gap-1 rounded-full p-1 ${cardClass}`}>
      {PAGES.map((page) => {
        const active = page.key === current;
        return (
          <Link
            key={page.key}
            href={page.href}
            aria-current={active ? "page" : undefined}
            className={`flex-1 rounded-full px-4 py-2 text-center text-[15px] ${focusClass} ${
              active ? "bg-[var(--tg-theme-bg-color,#ffffff)] font-medium" : hintClass
            }`}
          >
            {page.label}
          </Link>
        );
      })}
    </nav>
  );
}
