import { LeadPage } from "@/components/tg/admin/LeadPage";

export default async function LeadRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LeadPage leadId={id} />;
}
