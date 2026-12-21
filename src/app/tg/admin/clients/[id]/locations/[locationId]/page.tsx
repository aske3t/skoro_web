import { EditLocation } from "@/components/tg/admin/LocationEditor";

export default async function LocationPage({ params }: { params: Promise<{ id: string; locationId: string }> }) {
  const { id, locationId } = await params;
  return <EditLocation clientId={id} locationId={locationId} />;
}
