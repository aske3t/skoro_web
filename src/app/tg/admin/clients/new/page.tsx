import { NewClient } from "@/components/tg/admin/NewClient";

export default async function NewClientPage({ searchParams }: { searchParams: Promise<{ lead?: string | string[] }> }) {
  const { lead } = await searchParams;
  return <NewClient leadId={typeof lead === "string" ? lead : ""} />;
}
