import { OrderPage } from "@/components/tg/admin/OrderPage";

export default async function OrderRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <OrderPage orderId={id} />;
}
