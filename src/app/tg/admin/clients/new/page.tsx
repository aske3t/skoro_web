import Link from "next/link";

/** Форма нового клиента — шаг 3 (docs/tasks/client-admin.md). */
export default function NewClientPage() {
  return (
    <>
      <h1 className="text-xl font-semibold">Новый клиент</h1>
      <p className="mt-2">Форма появится на следующем шаге.</p>
      <Link href="/tg/admin/clients" className="mt-4 inline-block text-[var(--tg-theme-link-color,#2481cc)]">
        ← Все клиенты
      </Link>
    </>
  );
}
