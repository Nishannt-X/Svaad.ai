import { BookFlow } from "@/components/books";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <BookFlow id={id} page="checkout" />;
}
