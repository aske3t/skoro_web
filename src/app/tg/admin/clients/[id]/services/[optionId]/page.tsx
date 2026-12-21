import { EditService } from "@/components/tg/admin/NewService";

export default async function ServicePage({ params }: { params: Promise<{ id: string; optionId: string }> }) {
  const { id, optionId } = await params;
  return <EditService clientId={id} optionId={optionId} />;
}
