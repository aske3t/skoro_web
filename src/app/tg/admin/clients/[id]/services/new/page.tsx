import { NewService } from "@/components/tg/admin/NewService";

export default async function NewServicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <NewService clientId={id} />;
}
