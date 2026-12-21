import { NewLocation } from "@/components/tg/admin/LocationEditor";

export default async function NewLocationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <NewLocation clientId={id} />;
}
