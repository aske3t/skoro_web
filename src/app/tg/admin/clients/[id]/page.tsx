import { ClientCard } from "@/components/tg/admin/ClientCard";

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ClientCard clientId={id} />;
}
