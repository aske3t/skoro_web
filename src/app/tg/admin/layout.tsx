import { AdminShell } from "@/components/tg/admin/AdminShell";

// Страницы отдают пустой каркас: кто открыл, сервер при рендере не знает (ADR-0007 §2).
// Данные здесь не загружать. Динамический рендер даёт ответу `Cache-Control: no-store`;
// `noindex` — в общем layout Mini App.
export const dynamic = "force-dynamic";

export default function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <AdminShell>{children}</AdminShell>;
}
